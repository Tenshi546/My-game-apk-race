// ДЕРЕВЕНСКИЕ ГОНКИ — Node.js 18+, Express 4, Socket.IO 4
'use strict';
const fs=require('fs'),path=require('path'),http=require('http'),express=require('express'),{Server}=require('socket.io');
const app=express(),server=http.createServer(app),io=new Server(server,{cors:{origin:'*',methods:['GET','POST']}});
const PORT=process.env.PORT||3000,FILE=path.join(__dirname,'data.json');
app.use(express.static(__dirname));app.get('/health',(req,res)=>res.json({ok:true,online:io.engine.clientsCount}));
let profiles={},lobbies=new Map(),online=new Map(),clans=new Map();
try{profiles=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch{}
const fresh=n=>({nick:n,coins:1000,garage:['red'],upgrades:{red:{grip:0,acc:0,power:0}},friends:[],settings:{volume:65,vibrate:true},wins:0});
function save(){try{fs.writeFileSync(FILE,JSON.stringify(profiles,null,2))}catch(e){console.error('Не удалось сохранить данные',e)}}
setInterval(save,30000);
function nick(v){return String(v||'').trim().replace(/[^\p{L}\p{N}_ -]/gu,'').slice(0,16)}
function room(s){return s.data.room?lobbies.get(s.data.room):null}
function pub(l){return {code:l.code,host:l.host,mode:l.mode,map:l.map,players:[...l.players.values()].map(p=>({nick:p.nick,ready:p.ready,car:p.car}))}}
function broadcast(l){io.to(l.code).emit('lobbyUpdate',pub(l))}
function leave(s){let l=room(s);if(!l)return;l.players.delete(s.id);s.leave(l.code);s.data.room=null;if(!l.players.size)lobbies.delete(l.code);else{if(l.host===s.data.nick)l.host=l.players.values().next().value.nick;broadcast(l)}}
io.on('connection',s=>{
 s.on('login',raw=>{let n=nick(raw)||'Гонщик';s.data.nick=n;profiles[n]||=fresh(n);online.set(n,s.id);s.emit('profile',profiles[n])});
 s.on('saveProfile',d=>{let p=profiles[s.data.nick];if(!p||!d)return;for(let k of ['coins','garage','upgrades','friends','settings'])if(d[k]!==undefined)p[k]=d[k]});
 s.on('rename',(raw,cb)=>{let n=nick(raw),old=s.data.nick;if(n.length<2)return cb?.({error:'Некорректный ник'});if(profiles[n]&&n!==old)return cb?.({error:'Ник занят'});profiles[n]=profiles[old]||fresh(n);profiles[n].nick=n;delete profiles[old];online.delete(old);online.set(n,s.id);s.data.nick=n;cb?.({ok:true});save()});
 s.on('findFriend',(raw,cb)=>{let n=nick(raw);cb?.(profiles[n]?{nick:n,online:online.has(n)}:null)});
 s.on('addFriend',(raw,cb)=>{let n=nick(raw),p=profiles[s.data.nick];if(!p||!profiles[n]||n===p.nick)return cb?.({error:'Игрок не найден'});if(!p.friends.includes(n)){p.friends.push(n);p.coins+=50}cb?.({ok:true,coins:p.coins});s.emit('profile',p)});
 s.on('inviteFriend',raw=>{let n=nick(raw),id=online.get(n),l=room(s);if(id&&l)io.to(id).emit('invited',{from:s.data.nick,code:l.code})});
 s.on('createLobby',(d,cb)=>{leave(s);let code;do{code=Math.random().toString(36).slice(2,7).toUpperCase()}while(lobbies.has(code));let l={code,host:s.data.nick,mode:['duel','laps','survival'].includes(d?.mode)?d.mode:'laps',map:'Деревня',players:new Map(),started:false,finished:new Set()};lobbies.set(code,l);s.join(code);s.data.room=code;l.players.set(s.id,{nick:s.data.nick,ready:false,car:'ТРАКТОР GT'});cb?.(pub(l));s.emit('lobby',pub(l))});
 s.on('joinLobby',(raw,cb)=>{let code=String(raw||'').trim().toUpperCase(),l=lobbies.get(code);if(!l)return cb?.({error:'Лобби не найдено'});if(l.players.size>=5)return cb?.({error:'Лобби заполнено'});if(l.started)return cb?.({error:'Гонка уже началась'});leave(s);s.join(code);s.data.room=code;l.players.set(s.id,{nick:s.data.nick,ready:false,car:'ТРАКТОР GT'});cb?.(pub(l));broadcast(l);s.emit('lobby',pub(l))});
 s.on('ready',v=>{let l=room(s),p=l?.players.get(s.id);if(p){p.ready=!!v;broadcast(l)}});
 s.on('selectMap',m=>{let l=room(s);if(l&&l.host===s.data.nick&&['Деревня','Пустыня','Лес'].includes(m)){l.map=m;broadcast(l)}});
 s.on('startRace',()=>{let l=room(s);if(!l||l.host!==s.data.nick)return;if(l.players.size<(l.mode==='duel'?2:2)||[...l.players.values()].some(p=>!p.ready))return s.emit('errorMsg','Нужно минимум 2 игрока и готовность всех');l.started=true;l.startedAt=Date.now();l.finished.clear();for(const p of l.players.values())p.state=null;io.to(l.code).emit('raceStart',{mode:l.mode,map:l.map,players:[...l.players.values()].map(p=>p.nick)})});
 s.on('updateCar',d=>{let l=room(s);if(!l?.started||!d)return;let p=l.players.get(s.id);if(!p)return;let vals=['x','y','z','angle','speed','progress','lap'];for(let k of vals)if(!Number.isFinite(Number(d[k])))return;let now=Date.now();if(p.last&&now-p.last<35)return;p.last=now;if(Math.abs(d.x)>100||Math.abs(d.z)>100||d.speed<0||d.speed>170||d.progress<0||d.progress>1||d.lap<1||d.lap>4)return;p.state={nick:p.nick,x:+d.x,y:+d.y,z:+d.z,angle:+d.angle,speed:+d.speed,progress:+d.progress,lap:+d.lap};if(!l.broadcastAt||now-l.broadcastAt>=50){l.broadcastAt=now;io.to(l.code).emit('raceState',[...l.players.values()].filter(q=>q.state).map(q=>q.state))}});
 s.on('finishRace',d=>{let l=room(s);if(!l?.started)return;let p=l.players.get(s.id);if(!p||l.finished.has(s.id))return;let elapsed=Date.now()-l.startedAt,required=l.mode==='duel'?12000:25000;if(elapsed<required||Number(d?.time)<required)return s.emit('errorMsg','Результат не прошёл проверку времени');l.finished.add(s.id);p.finishTime=elapsed;if(l.finished.size===l.players.size){let ordered=[...l.players.entries()].sort((a,b)=>a[1].finishTime-b[1].finishTime),prizes=[200,100,50,20,20],results=ordered.map(([id,q],i)=>{let prof=profiles[q.nick],reward=prizes[i]||20;if(prof){prof.coins+=reward;if(i===0)prof.wins++}return {nick:q.nick,place:i+1,time:fmt(q.finishTime),reward}});io.to(l.code).emit('raceFinished',{results});l.started=false;for(let q of l.players.values())q.ready=false;broadcast(l);save()}});
 s.on('chatMessage',raw=>{let l=room(s),text=String(raw||'').trim().slice(0,100);if(l&&text)io.to(l.code).emit('chatMessage',{nick:s.data.nick,text})});
 s.on('disconnect',()=>{let n=s.data.nick;if(n&&online.get(n)===s.id)online.delete(n);leave(s);save()});
});
function fmt(ms){let t=Math.floor(ms/1000);return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')}
server.listen(PORT,()=>console.log('Village Racers server listening on '+PORT));