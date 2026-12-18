// Only the optional two-device practice link uses the relay. No retained publications,
// no live room credentials. A fresh key stays in the URL fragment.
const visitor=params.get("view")==="player";
let link=null,peer="",pending=null,ack="",version=0,remoteAt=0;
const rand=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
const device=rand();
const gallery={},downloaded={},incomingPhotos={};
function sendDemoPhoto(kind,src){
  if(visitor || !["cover","group"].includes(kind))return;
  gallery[kind]={src,id:rand()};
  panel("player").receivePairPhoto(kind,src);
  if(peer)sendPicture(kind);
}
function sendPicture(kind){
  const {src,id}=gallery[kind];
  const n=Math.max(1,Math.ceil(src.length/11000));
  for(let i=0;i<n;i++)link?.send("picture",{peer,kind,id,i,n,chunk:src.slice(i*11000,(i+1)*11000)});
}
function receivePicture(d){
  const {kind,id,i,n,chunk}=d;
  if(!["cover","group"].includes(kind) || !Number.isInteger(i) || !Number.isInteger(n) || n<1 || n>14 || i<0 || i>=n || typeof chunk!=="string" || chunk.length>11000)return;
  if(incomingPhotos[kind]?.id!==id)incomingPhotos[kind]={id,parts:Array(n).fill(null)};
  const parts=incomingPhotos[kind].parts;
  parts[i]=chunk;
  if(!parts.includes(null)){
    panel("player").receivePairPhoto(kind,parts.join(""));
    downloaded[kind]=id;delete incomingPhotos[kind];
  }
}
const statusText=v=>el("status").textContent=v;
function messageHost(data){
  pending={...data,id:rand()};statusText("送信中");
  link?.send("score",pending);
}
function syncStage(){
  version++;
  if(peer)link?.send("stage",{snapshot:last,version,ack,peer});
}
function displayMirror(on){
  el("player").inert=on;
  const review=panel("player").document.getElementById("scoreReview");
  if(on && review.open)review.close();
  el("mirror").hidden=!on;
  panel("host").document.getElementById("pairPlay").disabled=on;
  layout();
}
function receiveGuest(kind,body,sender){
  if(kind==="bye" && sender===peer){
    peer="";displayMirror(false);statusText("連動中");return;
  }
  if(kind!=="join" && kind!=="score")return;
  if(peer && sender!==peer && Date.now()-remoteAt<15000){link.send("busy",{peer:sender});return}
  remoteAt=Date.now();
  if(sender!==peer){
    peer=sender;ack="";displayMirror(true);el("invite").close();
    statusText("スマホ連動中");
  }
  if(kind==="join")for(const k of Object.keys(gallery))if(body.photos?.[k]!==gallery[k].id)sendPicture(k);
  if(kind==="score" && body.id!==ack && last.step==null && body.rev===last.rev){
    ack=body.id;
    panel("host").pairAccept(body);
    panel("player").pairReceive(last,true);
    statusText("スマホ連動中");
  }
  link.send("stage",{snapshot:last,version,ack,peer});
}
function receiveStage(kind,data){
  if(kind==="closed"){endVisitor();return}
  if(data.peer!==device)return;
  if(kind==="picture"){receivePicture(data);return}
  if(kind==="busy"){statusText("使用中");el("hint").textContent="参加者画面は別の端末で使用中です。";el("guestPanel").hidden=true;return}
  if(kind!=="stage" || data.version<version)return;
  remoteAt=Date.now();
  const s=data.snapshot;
  if(pending && (pending.id===data.ack || pending.rev!==s.rev || s.step!==null))pending=null;
  const apply=!last || last.rev!==s.rev || last.step!==s.step || last.mc!==s.mc;
  version=data.version;
  if(apply)panel("player").pairReceive(s);
  guide(s);
  el("guestPanel").hidden=false;
  el("player").inert=false;
  statusText(pending?"送信中":"連動中");
}
function endVisitor(){
  el("guestPanel").hidden=true;
  statusText("終了");
  el("hint").textContent="管理者が連動を終了しました。新しい参加者用リンクでお試しください。";
  const l=link;link=null;l?.close();
}
async function connectDemo(token){
  if(!/^[a-f0-9]{64}$/.test(token) || !crypto.subtle)throw Error("invalid link");
  const transport=panel(visitor?"player":"host");
  const key=await crypto.subtle.importKey("raw",Uint8Array.from(token.match(/../g),v=>parseInt(v,16)),{name:"AES-GCM"},false,["encrypt","decrypt"]);
  const topic="golf-pair-v1/"+Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))),v=>v.toString(16).padStart(2,"0")).join("");
  await transport.loadMqttLib();
  const client=transport.mqtt.connect(transport.MQTT_BROKER_URLS[0],{clientId:"demo-"+device,clean:true,reconnectPeriod:2400,keepalive:25,connectTimeout:18000});
  const incoming=topic+(visitor?"/stage":"/score"),outgoing=topic+(visitor?"/score":"/stage");
  let seq=0,seen=new Map(),active=false;
  let sending=Promise.resolve(),receiving=Promise.resolve();
  function send(kind,data={}){
    sending=sending.then(()=>transmit(kind,data)).catch(()=>{});
    return sending;
  }
  async function transmit(kind,data={}){
    if(!client.connected)return;
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const plain=new TextEncoder().encode(JSON.stringify({kind,data,device,n:++seq}));
    const bytes=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,plain));
    if(client.connected)client.publish(outgoing,btoa(String.fromCharCode(...iv,...bytes)),{qos:1,retain:false});
  }
  const api={send,close(){clearInterval(timer);client.end(false)}};
  link=api;
  const pulse=()=>{
    if(link!==api)return;
    if(visitor){
      if(active){if(pending)send("score",pending);else send("join",{photos:{...downloaded}})}
      if(Date.now()-remoteAt>16000){
        statusText("接続待ち");el("player").inert=true;
        el("hint").textContent="管理者画面に接続しています。管理者がページを開いているか確認してください。";
      }
    }else if(peer && Date.now()-remoteAt>16000){
      peer="";displayMirror(false);statusText("連動中");
    }
  };
  const timer=setInterval(pulse,3500);
  client.on("connect",()=>client.subscribe(incoming,{qos:1},err=>{
    if(link!==api || err)return;
    active=true;
    if(!visitor)el("inviteNote").textContent="参加者のスマホで読み取ってください。管理者画面は開いたままにしてください。";
    pulse();
  }));
  client.on("close",()=>{if(link===api){active=false;if(visitor){statusText("再接続中");el("player").inert=true}else el("inviteNote").textContent="通信を再接続しています。"}});
  client.on("error",()=>{if(link===api && !visitor)el("inviteNote").textContent="通信を確認してください。自動で再接続します。"});
  client.on("message",(topic,buf)=>{
    receiving=receiving.then(()=>receiveFrame(topic,buf)).catch(()=>{});
  });
  async function receiveFrame(topic,buf){
    if(link!==api || topic!==incoming || buf.length>30000)return;
    try{
      const raw=Uint8Array.from(atob(buf.toString()),ch=>ch.charCodeAt(0));
      const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:raw.slice(0,12)},key,raw.slice(12));
      const msg=JSON.parse(new TextDecoder().decode(plain));
      if(link!==api || !(msg.n>(seen.get(msg.device)||0)))return;
      seen.set(msg.device,msg.n);
      if(visitor)receiveStage(msg.kind,msg.data);
      else receiveGuest(msg.kind,msg.data,msg.device);
    }catch{}
  }
}
function visitorReady(){
  if(!panel("player").pairReceive || link)return;
  connectDemo(location.hash.slice(1)).catch(()=>{
    statusText("接続不可");el("hint").textContent="管理者に表示されたQRコードか、参加者用リンク全体で開き直してください。";
  });
}
if(visitor){
  document.body.classList.add("visitor");
  document.body.dataset.side="player";
  document.title="参加者専用｜連動デモ";
  document.querySelector("h1").textContent="参加者専用 · 山田 健";
  el("hostPanel").remove();el("guestPanel").hidden=true;
  document.querySelector("nav").hidden=true;
  for(const id of ["invite","issue","restart"])el(id).remove();
  el("hint").textContent="管理者画面と接続しています…";
}else{
  el("issue").onclick=async()=>{
    if(!last)return;
    el("invite").showModal();if(link)return;
    const token=rand()+rand();
    const url=new URL(location.pathname,location.origin);
    url.search="?view=player";url.hash=token;el("playerUrl").value=url.href;
    el("inviteNote").textContent="接続を準備しています…";
    el("qr").textContent="";
    const a=panel("host");
    a.loadQrLib().then(()=>{
      if(el("playerUrl").value!==url.href)return;
      const qr=a.qrcode(0,"M");qr.addData(url.href);qr.make();
      el("qr").innerHTML=qr.createSvgTag(4,16);
    }).catch(()=>{});
    try{await connectDemo(token)}catch{el("inviteNote").textContent="通信環境を確認し、もう一度お試しください。"}
  };
  el("copy").onclick=async()=>{
    try{await navigator.clipboard.writeText(el("playerUrl").value);el("copy").textContent="コピーしました"}
    catch{el("playerUrl").select();el("copy").textContent="選択したリンクをコピーしてください"}
    setTimeout(()=>el("copy").textContent="参加者用リンクをコピー",2400);
  };
  el("endLink").onclick=async()=>{
    const l=link;link=null;peer="";displayMirror(false);
    statusText("連動中");el("invite").close();
    if(l){await l.send("closed");l.close()}
  };
}
window.addEventListener("pagehide",()=>link?.send(visitor?"bye":"closed"));
