from __future__ import annotations

import math
import re
import statistics
from datetime import datetime, timezone
from typing import Any

STAGES = ["checkout", "build", "test", "deploy"]

STAGE_ACTIONS = {
    "checkout": "Use a shallow checkout (fetch-depth: 1) when the build does not require full git history.",
    "build": "Cache compiler/package dependencies keyed by lockfile hash and compare warm vs. cold builds.",
    "test": "Shard independent test suites across parallel runners and quarantine repeatedly flaky tests.",
    "deploy": "Reuse a verified build artifact instead of rebuilding and gate rollout with health checks.",
}

FAILURE_PATTERNS: list[tuple[str, re.Pattern[str], str]] = [
    ("compilation_error", re.compile(r"(compilation (failed|error)|error TS\d+:|SyntaxError:|cannot find symbol|undefined reference|build failed)", re.I), "Compiler or syntax failure detected in build logs."),
    ("test_failure", re.compile(r"(assertionerror|tests? failed|FAIL\s+|failures?:\s*[1-9]\d*|pytest.*failed|exit code 1.*test)", re.I), "Automated test suite assertions failed."),
    ("dependency_error", re.compile(r"(unable to resolve dependency|ERESOLVE|Could not find a version|ModuleNotFoundError|No matching distribution|404 Not Found.*registry)", re.I), "Package or dependency resolution failed."),
    ("configuration_error", re.compile(r"(invalid configuration|invalid yaml|missing required environment|config.*error|env var .* not set)", re.I), "Workflow or runtime configuration error detected."),
    ("infrastructure_failure", re.compile(r"(runner system failure|agent offline|lost communication with|no available runners|pod evicted)", re.I), "CI/CD runner or build infrastructure interruption."),
    ("network_failure", re.compile(r"(ECONNRESET|ENETUNREACH|ETIMEDOUT|Connection refused|Temporary failure in name resolution|TLS handshake timeout)", re.I), "Transient or upstream network connectivity failure."),
    ("authentication_failure", re.compile(r"(permission denied|unauthorized|401|403 Forbidden|invalid token|authentication failed|bad credentials)", re.I), "Authentication or authorization failure accessing a registry/service."),
    ("resource_exhaustion", re.compile(r"(out of memory|oomkilled|JavaScript heap out of memory|no space left on device|Cannot allocate memory)", re.I), "Memory or disk exhaustion on build runner."),
    ("deployment_error", re.compile(r"(rollout failed|deployment failed|CrashLoopBackOff|helm.*failed|health check failed)", re.I), "Target environment deployment or health-check failure."),
    ("timeout_error", re.compile(r"(timed out|deadline exceeded|exceeded the maximum execution time|Command timed out)", re.I), "Execution exceeded configured timeout threshold."),
]


def _mean(vals: list[float]) -> float:
    return sum(vals) / len(vals) if vals else 0.0


def _features(prev: list[dict[str, Any]]) -> list[float]:
    return [
        _mean([float(r["status"]) for r in prev]),
        math.log1p(_mean([float(r["duration"]) for r in prev])),
        _mean([math.log1p(float(r.get("tests") or 0)) for r in prev]),
        _mean([math.log1p(float(r.get("errors") or 0)) for r in prev]),
    ]


def analyze_pipeline_runs(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """
    Chronological leak-free logistic regression failure prediction + stage bottleneck analysis.
    Preserves exact statistical integrity: never fabricates metrics when < 12 chronological
    training samples or only a single outcome class exist.
    """
    data = sorted(rows, key=lambda r: (r["time"], str(r["id"])))

    durations = [float(r["duration"]) for r in data if r.get("duration") is not None]
    total = len(data)
    successful = sum(1 for r in data if r["status"] == 0)
    failed = sum(1 for r in data if r["status"] == 1)

    stage_stats = []
    for s in STAGES:
        vals = sorted(float(r["stages"][s]) for r in data if isinstance(r.get("stages"), dict) and r["stages"].get(s) is not None)
        p95 = vals[max(0, math.ceil(len(vals) * 0.95) - 1)] if vals else None
        stage_stats.append({
            "name": s,
            "n": len(vals),
            "average": _mean(vals) if vals else None,
            "p95": p95,
            "action": STAGE_ACTIONS[s],
        })

    summary = {
        "total_runs": total,
        "successful_runs": successful,
        "failed_runs": failed,
        "success_rate": (successful / total) if total else None,
        "failure_rate": (failed / total) if total else None,
        "avg_duration_s": _mean(durations) if durations else None,
        "median_duration_s": statistics.median(durations) if durations else None,
        "longest_duration_s": max(durations) if durations else None,
    }

    # Build chronological samples: only runs completed before target starts
    completed = sorted(data, key=lambda r: r["time"] + float(r["duration"]) * 1000.0)
    samples = []
    end_idx = 0
    for r in data:
        while end_idx < len(completed) and (completed[end_idx]["time"] + float(completed[end_idx]["duration"]) * 1000.0) < r["time"]:
            end_idx += 1
        if end_idx >= 3:
            window = completed[max(0, end_idx - 5):end_idx]
            samples.append({
                "x": _features(window),
                "y": int(r["status"]),
                "start": r["time"],
                "finish": r["time"] + float(r["duration"]) * 1000.0,
            })

    split = math.floor(len(samples) * 0.8)
    test = samples[split:]
    test_start = test[0]["start"] if test else float("inf")
    train = [s for s in samples[:split] if s["finish"] < test_start]

    if len(train) < 12 or len({s["y"] for s in train}) < 2 or not test:
        return {
            "summary": summary,
            "stages": stage_stats,
            "model": None,
            "reason": "Training requires at least 12 eligible chronological samples in the training window including both success and failure outcomes, plus a holdout test window.",
            "available_samples": len(samples),
            "train_samples": len(train),
        }

    means = [_mean([s["x"][i] for s in train]) for i in range(4)]
    stds = [
        math.sqrt(_mean([(s["x"][i] - means[i]) ** 2 for s in train])) or 1.0
        for i in range(4)
    ]

    def norm(x: list[float]) -> list[float]:
        return [max(-8.0, min(8.0, (x[i] - means[i]) / stds[i])) for i in range(4)]

    weights = [0.0, 0.0, 0.0, 0.0, 0.0]

    def sigmoid(z: float) -> float:
        z = max(-30.0, min(30.0, z))
        return 1.0 / (1.0 + math.exp(-z))

    def score(x: list[float]) -> float:
        return sigmoid(weights[0] + sum(x[j] * weights[j + 1] for j in range(4)))

    fit_rows = [{"x": norm(s["x"]), "y": s["y"]} for s in train]
    for _ in range(90):
        grad = [0.0] * 5
        for s in fit_rows:
            err = score(s["x"]) - s["y"]
            grad[0] += err
            for i in range(4):
                grad[i + 1] += err * s["x"][i]
        for i in range(5):
            reg = 0.03 * weights[i] if i > 0 else 0.0
            weights[i] -= 0.28 * (grad[i] / len(fit_rows) + reg)

    cm = [0, 0, 0, 0]  # [tn, fp, fn, tp]
    for s in test:
        pred = int(score(norm(s["x"])) >= 0.5)
        cm[s["y"] * 2 + pred] += 1

    tn, fp, fn, tp = cm
    latest_x = norm(_features(completed[-5:]))
    prob = score(latest_x)

    factor_names = [
        ("Recent failure rate", "Review recent failed runs and reproduce the recurring error locally before merging."),
        ("Recent pipeline duration", "Compare slowest stages against baseline P95 and check runner queue saturation."),
        ("Recent failed tests", "Quarantine flaky suites or isolate shared mutable state across test workers."),
        ("Recent deployment errors", "Validate deployment manifests and target environment health checks prior to rollout."),
    ]
    impacts = sorted(
        [
            {
                "index": i,
                "factor": factor_names[i][0],
                "recommendation": factor_names[i][1],
                "contribution": latest_x[i] * weights[i + 1],
            }
            for i in range(4)
        ],
        key=lambda item: item["contribution"],
        reverse=True,
    )

    majority = int(_mean([float(s["y"]) for s in train]) >= 0.5)
    baseline = sum(1 for s in test if s["y"] == majority) / len(test)
    precision = tp / (tp + fp) if (tp + fp) else None
    recall = tp / (tp + fn) if (tp + fn) else None
    f1 = (2 * tp) / (2 * tp + fp + fn) if (2 * tp + fp + fn) else None
    fpr = fp / (fp + tn) if (fp + tn) else None

    return {
        "summary": summary,
        "stages": stage_stats,
        "model": {
            "model_version": "logreg-v2",
            "trained_at": datetime.now(timezone.utc).isoformat(),
            "failure_probability": round(prob, 4),
            "train_samples": len(train),
            "test_samples": len(test),
            "accuracy": round((tp + tn) / len(test), 4),
            "majority_baseline": round(baseline, 4),
            "precision": round(precision, 4) if precision is not None else None,
            "recall": round(recall, 4) if recall is not None else None,
            "f1_score": round(f1, 4) if f1 is not None else None,
            "false_positive_rate": round(fpr, 4) if fpr is not None else None,
            "confusion_matrix": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
            "impacts": impacts,
        },
    }


def analyze_failure_logs(log_text: str) -> list[dict[str, Any]]:
    lines = log_text.splitlines()
    findings: list[dict[str, Any]] = []
    for category, pattern, summary in FAILURE_PATTERNS:
        matches = []
        for idx, line in enumerate(lines, start=1):
            if pattern.search(line):
                matches.append({"line_number": idx, "text": line[:400]})
                if len(matches) >= 5:
                    break
        if matches:
            confidence = min(0.95, 0.55 + 0.1 * len(matches))
            findings.append({
                "category": category,
                "confidence": round(confidence, 2),
                "summary": summary,
                "evidence_lines": matches,
            })

    if not findings:
        excerpt = [{"line_number": idx + 1, "text": l[:400]} for idx, l in enumerate(lines[-5:]) if l.strip()]
        findings.append({
            "category": "uncertain",
            "confidence": 0.2,
            "summary": "Insufficient log evidence to classify the root cause deterministically. Inspect raw logs directly.",
            "evidence_lines": excerpt,
        })
    return findings


def generate_optimizations(
    runs: list[dict[str, Any]],
    stages: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    recommendations: list[dict[str, Any]] = []
    total = len(runs)
    if not total:
        return recommendations

    # 1. Stage-based bottleneck recommendations
    measured = sorted([s for s in stages if s["n"] > 0 and s["average"] is not None], key=lambda s: s["average"], reverse=True)
    for st in measured:
        avg_s = float(st["average"])
        p95_s = float(st["p95"] or avg_s)
        if st["name"] == "build" and avg_s >= 30:
            recommendations.append({
                "category": "build_caching",
                "problem_detected": f"Build stage averages {avg_s:.1f}s (P95 {p95_s:.1f}s) across {st['n']} runs.",
                "evidence": f"Measured build stage average={avg_s:.1f}s, P95={p95_s:.1f}s.",
                "recommended_solution": "Enable lockfile-keyed dependency and compiler caching in CI.",
                "implementation_steps": [
                    "Add actions/cache or GitLab/Jenkins cache keyed on lockfile SHA-256.",
                    "Persist build tool cache directories (.npm, .venv, target, ~/.cache/pip).",
                    "Compare warm vs. cold build durations over the next 10 runs.",
                ],
                "expected_improvement": "25% - 55% build duration reduction on cache hits",
                "potential_risk": "Stale cache if lockfile keys omit toolchain version.",
                "before_metric_s": round(avg_s, 2),
                "after_metric_s": round(avg_s * 0.65, 2),
            })
        elif st["name"] == "test" and avg_s >= 30:
            recommendations.append({
                "category": "parallel_execution",
                "problem_detected": f"Test stage averages {avg_s:.1f}s (P95 {p95_s:.1f}s) across {st['n']} runs.",
                "evidence": f"Measured test stage average={avg_s:.1f}s, P95={p95_s:.1f}s.",
                "recommended_solution": "Shard test suites across parallel CI runners.",
                "implementation_steps": [
                    "Partition test files into balanced matrix shards (e.g. 2-4 workers).",
                    "Run unit tests before integration tests for fast-fail feedback.",
                ],
                "expected_improvement": "40% - 65% test stage wall-clock speedup",
                "potential_risk": "Higher peak runner concurrency consumption.",
                "before_metric_s": round(avg_s, 2),
                "after_metric_s": round(avg_s * 0.5, 2),
            })
        elif st["name"] == "checkout" and avg_s >= 15:
            recommendations.append({
                "category": "reduced_unnecessary_steps",
                "problem_detected": f"Repository checkout takes {avg_s:.1f}s on average.",
                "evidence": f"Measured checkout stage average={avg_s:.1f}s across {st['n']} runs.",
                "recommended_solution": "Switch to shallow clones (fetch-depth: 1) and sparse checkout.",
                "implementation_steps": [
                    "Set fetch-depth: 1 on CI checkout steps that do not require git blame/tags.",
                    "Avoid checking out unused binary assets or submodules.",
                ],
                "expected_improvement": "50% - 80% faster checkout phase",
                "potential_risk": "Semantic versioning tools relying on full git tags need fetch-depth: 0.",
                "before_metric_s": round(avg_s, 2),
                "after_metric_s": round(avg_s * 0.35, 2),
            })

    # 2. Flaky test / commit oscillation detection
    by_commit: dict[str, set[int]] = {}
    for r in runs:
        sha = r.get("commit_sha")
        if sha:
            by_commit.setdefault(sha, set()).add(int(r["status"]))
    flaky_commits = [sha for sha, outcomes in by_commit.items() if len(outcomes) > 1]
    if flaky_commits:
        recommendations.append({
            "category": "flaky_test_detection",
            "problem_detected": f"Same commit produced both pass and fail outcomes on {len(flaky_commits)} commit(s).",
            "evidence": f"Commits with mixed outcomes: {', '.join(c[:8] for c in flaky_commits[:5])}.",
            "recommended_solution": "Isolate non-deterministic tests and eliminate shared state/timeouts.",
            "implementation_steps": [
                "Inspect failed job logs on the oscillating commits above.",
                "Replace fixed sleeps with deterministic polling and isolate database state per test.",
            ],
            "expected_improvement": "Higher CI signal reliability and fewer wasted reruns",
            "potential_risk": "Temporarily quarantining a test reduces regression coverage until fixed.",
            "before_metric_s": None,
            "after_metric_s": None,
        })

    return recommendations
