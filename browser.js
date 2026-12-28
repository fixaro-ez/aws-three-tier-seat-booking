import {UserManager} from 'oidc-client-ts'
const $=id=>document.getElementById(id)
const {pool,client,domain,local}=window.settings
let user,manager,selection
const eventBox=$('event')
function button(label,action){
  const el=document.createElement('button')
  el.textContent=label
  el.onclick=action
  return el
}
async function start(){
  if(local){
    user=sessionStorage.getItem('user')||'Alice'
    for(const name of ['Alice','Bob']){
      $('account').append(button(name===user?'✓ '+name:name,()=>{
        sessionStorage.setItem('user',name)
        location.reload()
      }))
    }
  }else{
    const authority='https://cognito-idp.us-east-1.amazonaws.com/'+pool
    manager=new UserManager({authority,client_id:client,redirect_uri:location.origin+'/callback',
      response_type:'code',scope:'openid',automaticSilentRenew:false,loadUserInfo:false,
      metadata:{issuer:authority,authorization_endpoint:domain+'/oauth2/authorize',token_endpoint:domain+'/oauth2/token',jwks_uri:authority+'/.well-known/jwks.json'}})
    if(location.pathname==='/callback'){
      await manager.signinRedirectCallback()
      history.replaceState({},'','/')
    }
    user=await manager.getUser()
    if(!user||user.expired){
      $('account').append(button('Sign in',()=>manager.signinRedirect()))
      $('status').textContent='Sign in to view seats.'
      return
    }
    $('account').append(button('Sign out',async()=>{
      await manager.removeUser()
      location.href=domain+'/logout?client_id='+encodeURIComponent(client)+'&logout_uri='+encodeURIComponent(location.origin+'/')
    }))
  }
  eventBox.onchange=refresh
  $('refresh').onclick=refresh
  $('book').onclick=book
  await refresh()
}
function request(path,method='GET',id){
  const headers={Authorization:'Bearer '+(local?user:user.access_token)}
  if(id) headers['Idempotency-Key']=id
  return fetch('/api/'+path,{headers,method})
}
function lock(value){
  eventBox.disabled=$('refresh').disabled=$('map').inert=value
  $('book').disabled=value||!selection
}
async function refresh(message=''){

  selection=null
  lock(true)
  $('choice').textContent='No seat selected'
  $('map').replaceChildren()
  $('mine').replaceChildren()
  $('status').textContent='Loading seats…'
  try{
    const result=await request(eventBox.value)
    if(result.status===401){location.reload();return}
    if(!result.ok) throw Error()
    const items=await result.json()
    for(const row of 'ABCDEF'){
      for(let i=1;i<=10;i++){
        const seat=row+i
        const taken=items.find(x=>x.seat===seat)
        const el=button(seat,()=>{
          document.querySelector('.chosen')?.classList.remove('chosen')
          el.className='chosen'
          selection=seat
          $('choice').textContent='Seat '+seat
          $('status').textContent=eventBox.selectedOptions[0].text
          lock(false)
        })
        if(taken){
          el.disabled=true
          el.className=taken.confirmation?'mine':'taken'
          if(taken.confirmation){
            const p=document.createElement('p')
            p.textContent=seat+' · '+taken.confirmation
            $('mine').append(p)
          }
        }
        $('map').append(el)
      }
    }
    $('status').textContent=typeof message==='string'?message:''
  }catch{$('status').textContent='Cannot load seats. Refresh to retry.'}
  finally{lock(false)}
}
async function book(){
  lock(true)
  const path=eventBox.value+'/'+selection
  const key=(local?user:user.profile.sub)+'/'+path
  const id=sessionStorage.getItem(key)||crypto.randomUUID()
  sessionStorage.setItem(key,id)
  try{
    const result=await request(path,'POST',id)
    if(result.status===401){location.reload();return}
    if(result.status===409) return refresh('Seat already taken. Choose another.')
    if(!result.ok) throw Error()
    const data=await result.json()
    await refresh('Confirmed · '+data.seat)
  }catch{$('status').textContent='Confirmation uncertain. Retry the same seat.';lock(false)}
}
start().catch(()=>{$('status').textContent='Sign-in failed. Return to the home page and try again.'})
