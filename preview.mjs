import {readFileSync,writeFileSync} from 'node:fs'
import {buildSync} from 'esbuild'

// Replace only the network transport in the standalone preview.
function previewRequest(path,method='GET',id){
  const [event,seat]=path.split('/')
  const records=JSON.parse(sessionStorage.getItem('seats')||'{}')
  if(method==='GET'){
    const seats=Object.values(records).filter(item=>item.event===event)
    return Response.json(seats.map(item=>item.owner===user?item:{seat:item.seat}))
  }
  const old=records[path]
  if(old && (old.owner!==user || old.id!==id)) return new Response(null,{status:409})
  records[path]=old||{event,seat,owner:user,id,confirmation:crypto.randomUUID()}
  sessionStorage.setItem('seats',JSON.stringify(records))
  return Response.json(records[path])
}

const source=readFileSync('browser.js','utf8')
const start=source.indexOf('function request(')
const end=source.indexOf('function lock(',start)
if(start<0||end<start) throw Error('Check browser transport boundaries')
const script=source.slice(0,start)+previewRequest.toString().replace('previewRequest','request')+'\n'+source.slice(end)
const bundle=buildSync({stdin:{contents:script,resolveDir:process.cwd()},bundle:true,write:false,minify:true}).outputFiles[0].text
const html=readFileSync('web/index.html','utf8')
const page=html.replace('<main>', '<main><p>Browser demo · Simulated users · Data stays in this tab. <button id="reset">Reset</button></p>')
  .replace(/<script src="\/config.js".*?<\/script><script src="\/app.js"><\/script>/,()=>`<script>
window.settings={local:true}
document.getElementById('reset').onclick=()=>{sessionStorage.removeItem('seats');location.reload()}
${bundle}
</script>`)
if(page.includes('src="/app.js"')) throw Error('Preview scripts missing')
writeFileSync('docs/index.html',page)
