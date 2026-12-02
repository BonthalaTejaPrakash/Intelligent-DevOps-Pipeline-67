import {readFile,writeFile,mkdir,copyFile,cp,rm} from 'node:fs/promises';
const read=p=>readFile(p,'utf8');
const shell=(await read('index.html')).replace('</head>','<link rel="stylesheet" href="/style.css"></head>');
const assets={'/':['text/html',shell],'/index.html':['text/html',shell],'/style.css':['text/css',await read('style.css')],'/workspace.js':['text/javascript',(await read('calendar.mjs')).replace(/^export /gm,'')+'\n'+(await read('brands.js'))+'\n'+(await read('workspace.js'))+'\n'+await read('console.js')],'/engine.js':['text/javascript',await read('engine.js')]};
const server=(await read('server/database.mjs'))+'\n'+(await read('server/accounts.mjs'))+'\n'+(await read('server/delivery.mjs'))+'\n'+(await read('server/providers.mjs'))+'\n'+(await read('server/guided.mjs'))+'\n'+(await read('server/api.mjs')).replace(/^import .*?;\s*/gm,'');
for(const name of ['privacy','terms'])assets['/'+name]=['text/html',await read('legal/'+name+'.html')];
assets['/favicon.svg']=['image/svg+xml',await read('favicon.svg')];
assets['/style.css'][1]+='\n'+await read('auth.css');
const handler=`export default {async fetch(r,e,ctx){const u=new URL(r.url);if(u.pathname.startsWith('/api/'))return api(r,e,ctx);const a=assets[u.pathname];if(!a)return new Response('Not found',{status:404});return new Response(a[1],{headers:{'Content-Type':a[0]+'; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-cache'}});}};`;
await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js',server+'\nconst assets='+JSON.stringify(assets)+';\n'+handler);
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');await rm('dist/index.html',{force:true});


await cp('drizzle','dist/.openai/drizzle',{recursive:true});
