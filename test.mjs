import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

test('booking, privacy and retries',async t=>{
  const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,LOCAL_DEMO:'1',PORT:'18081'}})
  t.after(()=>child.kill())
  const base='http://127.0.0.1:18081'
  for(let i=0;i<50;i++){
    if(await fetch(base+'/health').catch(()=>null))break
    await wait(100)
  }
  assert.equal(child.exitCode,null)
  const ids=[randomUUID(),randomUUID()]
  function call(i,path='/harbor/A1',post=true){
    return fetch(base+'/api'+path,{method:post?'POST':'GET',headers:{Authorization:'Bearer '+['Alice','Bob','invalid'][i],'Idempotency-Key':ids[i]||''}})
  }
  assert.equal((await call(2)).status,401)
  const results=await Promise.all([call(0),call(1)])
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  const winner=results.findIndex(r=>r.ok)
  const saved=await results[winner].json()
  assert.ok(saved.confirmation)
  assert.deepEqual(await (await call(winner)).json(),saved)
  assert.equal((await call(1-winner,'/harbor/A1',false)).status,404)
  assert.deepEqual(await (await call(1-winner,'/harbor',false)).json(),[{seat:'A1'}])
  assert.equal((await call(0,'/summit/A1')).status,200)
})
