import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {CognitoJwtVerifier} from 'aws-jwt-verify'
import {DynamoDBClient} from '@aws-sdk/client-dynamodb'
import {DynamoDBDocumentClient,PutCommand,GetCommand,QueryCommand} from '@aws-sdk/lib-dynamodb'

const {TABLE_NAME,USER_POOL_ID,CLIENT_ID,LOCAL_DEMO,PORT=8080}=process.env
const local=LOCAL_DEMO==='1'
if(!local && !(TABLE_NAME && USER_POOL_ID && CLIENT_ID)) throw Error('Missing AWS configuration')
const auth=local?null:CognitoJwtVerifier.create({userPoolId:USER_POOL_ID,clientId:CLIENT_ID,tokenUse:'access',scope:'openid'})
const db=local?null:DynamoDBDocumentClient.from(new DynamoDBClient({}))
const records=new Map()
const events=['harbor','summit']
const seats=[...'ABCDEF'].flatMap(row=>Array.from({length:10},(_,i)=>row+(i+1)))

async function reserve(item){
  const key=item.event+'/'+item.seat
  if(local){
    if(!records.has(key)) records.set(key,item)
    return records.get(key)
  }
  try{
    await db.send(new PutCommand({TableName:TABLE_NAME,Item:item,ConditionExpression:'attribute_not_exists(seat)'}))
    return item
  }catch(error){
    if(error.name!=='ConditionalCheckFailedException') throw error
    return (await db.send(new GetCommand({TableName:TABLE_NAME,Key:{event:item.event,seat:item.seat},ConsistentRead:true}))).Item
  }
}

createServer(async(req,res)=>{
  const trace=randomUUID()
  const send=(status,data)=>{
    res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Request-ID':trace})
    res.end(JSON.stringify(data))
    console.log(JSON.stringify({trace,status}))
  }
  try{
    if(req.url==='/health') return send(200,{ok:true})
    const [,api,event,seat,extra]=req.url.split('/')
    if(api!=='api'||!events.includes(event)||extra!==undefined||seat&&!seats.includes(seat)) return send(404,{})
    const token=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
    let owner
    if(local) owner=['Alice','Bob'].includes(token)?token:null
    else if(token){
      try{owner=(await auth.verify(token)).sub}catch{return send(401,{})}
    }
    if(!owner) return send(401,{})
    if(req.method==='GET'){
      const items=local?[...records.values()].filter(x=>x.event===event):(await db.send(new QueryCommand({
        TableName:TABLE_NAME,KeyConditionExpression:'#e = :e',ExpressionAttributeNames:{'#e':'event'},
        ExpressionAttributeValues:{':e':event},ConsistentRead:true
      }))).Items
      const visible=items.map(x=>x.owner===owner?{seat:x.seat,confirmation:x.confirmation}:{seat:x.seat})
      if(!seat) return send(200,visible)
      const mine=visible.find(x=>x.seat===seat&&x.confirmation)
      return mine?send(200,mine):send(404,{})
    }
    const id=req.headers['idempotency-key']
    if(req.method!=='POST'||!seat||!/^[-a-f0-9]{36}$/.test(id||'')) return send(400,{})
    const saved=await reserve({event,seat,owner,id,confirmation:randomUUID()})
    if(saved.owner!==owner||saved.id!==id) return send(409,{})
    send(200,{seat,confirmation:saved.confirmation})
  }catch(error){
    console.error(trace,error.name)
    send(503,{})
  }
}).listen(PORT,local?'127.0.0.1':'0.0.0.0')
