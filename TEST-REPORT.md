# Verification

The production build and all nine automated tests passed with Node's SQLite implementation. The tests use isolated databases. They exercise registration, failed and successful sign-in, logout, database reopen, pipeline import, run joins, notifications, preferences, private reports, calendar records and cross-account isolation. The connector test verifies GitHub consent, state validation, encrypted credentials, authorized repository selection and durable queue insertion with simulated provider responses. Additional checks cover anonymous access, webhook rejection, cross-origin writes, calendar dates and production assets.

Local tests do not establish hosted capacity, provider availability, live Google consent or recovery email delivery.
