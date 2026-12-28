import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
const api=spawn(process.execPath,['server.mjs'],{stdio:'inherit',env:{...process.env,LOCAL_DEMO:'1',PORT:'18080'}})
process.on('exit',()=>api.kill())
api.on('exit',()=>process.exit())
createServer(async(req,res)=>{
  if(req.url.startsWith('/api/')){
    try{
      const result=await fetch('http://127.0.0.1:18080'+req.url,{method:req.method,headers:{authorization:req.headers.authorization||'','idempotency-key':req.headers['idempotency-key']||''}})
      res.writeHead(result.status,{'Content-Type':'application/json'})
      return res.end(await result.text())
    }catch{res.writeHead(503);return res.end()}
  }
  if(req.url==='/config.js') return res.end('window.settings={local:true}')
  res.end(readFileSync(req.url==='/app.js'?'web/app.js':'web/index.html'))
}).listen(3000,'127.0.0.1',()=>console.log('http://127.0.0.1:3000'))
