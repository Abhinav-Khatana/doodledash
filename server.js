const express=require('express'),http=require('http'),fs=require('fs'),{Server}=require('socket.io');
const app=express(),srv=http.createServer(app),io=new Server(srv);
app.use((q,res,n)=>{res.set('X-Doodle','1');n()});
app.use(express.static(__dirname+'/public'));
const WORDS={};for(const l of ['easy','medium','hard'])WORDS[l]=[...new Set(fs.readFileSync(`${__dirname}/words/${l}.txt`,'utf8').split(/[,\n]/).map(w=>w.trim().toLowerCase()).filter(Boolean))];
const rooms=new Map();
const num=(v,a,b,d)=>Math.min(b,Math.max(a,Math.round(+v)||d));
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const online=r=>r.players.filter(p=>p.sid);
const say=(r,text,type='info',to)=>(to||[r.code]).forEach(t=>io.to(t).emit('chat',{text,type}));
function state(r){
  for(const p of online(r)){
    const knows=p.id===r.drawer||r.guessed.has(p.id)||r.phase==='reveal';
    io.to(p.sid).emit('state',{code:r.code,me:p.id,host:r.host,phase:r.phase,set:r.set,round:r.round,drawer:r.drawer,
      left:Math.max(0,Math.ceil((r.end-Date.now())/1000)),
      word:!r.word?'':knows?r.word:r.set.hidden?'???':[...r.word].map((c,i)=>c===' '?' ':r.hints.has(i)?c:'_').join(''),
      choices:p.id===r.drawer&&r.phase==='choose'?r.choices:[],
      gain:r.gain||{},players:r.players.map(q=>({av:q.av,streak:q.streak||0,id:q.id,name:q.name,score:q.score,on:!!q.sid,ok:r.guessed.has(q.id)}))});
  }
}
function pick(r){
  const lv=r.set.level==='mixed'?['easy','medium','hard']:[r.set.level];
  let all=[...new Set([...r.set.custom,...lv.flatMap(l=>WORDS[l])])];
  let fresh=all.filter(w=>!r.used.has(w));
  if(fresh.length<r.set.choices){r.used.clear();fresh=all}
  const c=shuffle(fresh).slice(0,r.set.choices);c.forEach(w=>r.used.add(w));return c;
}
function next(r){
  r.gain={};r.word='';r.guessed=new Set();r.hints=new Set();r.ops=[];io.to(r.code).emit('canvas',[]);
  if(online(r).length<2){r.phase='lobby';say(r,'Need at least 2 players.');return state(r)}
  let id=r.queue.shift();
  while(id&&!r.players.some(p=>p.id===id&&p.sid))id=r.queue.shift();
  if(!id){
    if(r.round>=r.set.rounds){r.phase='over';r.drawer=null;return state(r)}
    r.round++;r.queue=online(r).map(p=>p.id);id=r.queue.shift();
  }
  r.turn=(r.turn||0)+1;r.redo=[];r.drawer=id;r.phase='choose';r.choices=pick(r);r.end=Date.now()+15000;state(r);
}
function begin(r,w){r.word=w;r.phase='draw';r.end=Date.now()+r.set.time*1000;state(r)}
function reveal(r){r.players.forEach(q=>{if(q.id!==r.drawer&&!r.guessed.has(q.id))q.streak=0});r.phase='reveal';r.end=Date.now()+5000;say(r,`The word was “${r.word||'not chosen'}”`);state(r)}
setInterval(()=>{
  for(const [code,r] of rooms){
    if(!online(r).length){if(Date.now()-r.empty>600000)rooms.delete(code);continue}
    if(r.phase==='lobby'||r.phase==='over')continue;
    const left=r.end-Date.now();
    if(left<=0){if(r.phase==='choose')begin(r,r.choices[0]);else if(r.phase==='draw')reveal(r);else next(r);continue}
    if(r.phase==='draw'){
      const len=r.word.replace(/ /g,'').length,used=1-left/(r.set.time*1000);
      const want=Math.min(Math.floor(len/2),r.set.hints,Math.floor(used*(r.set.hints+1)));
      if(r.hints.size<want){const open=[...r.word].map((c,i)=>i).filter(i=>r.word[i]!==' '&&!r.hints.has(i));r.hints.add(shuffle(open)[0]);state(r)}
    }
  }
},500);
io.on('connection',s=>{
  let r,p;
  s.on('join',(d={},cb)=>{
    if(typeof cb!=='function'||p)return;d=d||{};
    const name=String(d.name||'').trim().slice(0,16),token=String(d.token||'');
    if(!name||token.length<8)return cb({error:'Enter a username.'});
    let code=String(d.code||'').toUpperCase();
    if(d.create){
      do code=Math.random().toString(36).slice(2,7).toUpperCase();while(rooms.has(code));
      rooms.set(code,{code,players:[],phase:'lobby',set:{hints:2,choices:3,rounds:3,time:80,level:'mixed',custom:[]},used:new Set(),guessed:new Set(),hints:new Set(),ops:[],queue:[],round:0,word:'',end:0});
    }
    r=rooms.get(code);
    if(!r)return cb({error:'Room not found. Check the code.'});
    if(r.banned?.has(token)){r=null;return cb({error:'The host removed you from this room.'})}
    p=r.players.find(q=>q.token===token);
    if(!p){
      if(r.players.length>=12){r=null;return cb({error:'Room is full.'})}
      p={id:Math.random().toString(36).slice(2,10),token,name,score:0,av:num(d.av,0,99999,0)};r.players.push(p);
      if(r.phase!=='lobby')r.queue.push(p.id);
    }
    p.name=name;p.av=num(d.av,0,99999,0);
    if(p.sid){const old=io.sockets.sockets.get(p.sid);old?.emit('replaced');old?.disconnect(true)}
    p.sid=s.id;s.join(code);if(!r.players.some(q=>q.id===r.host&&q.sid))r.host=p.id;
    cb({code});s.emit('canvas',r.ops);say(r,`${p.name} joined`);state(r);
  });
  const host=()=>p&&p.id===r.host, drawing=()=>p&&p.id===r.drawer&&r.phase==='draw';
  s.on('start',(d={})=>{
    d=d||{};if(!host()||!['lobby','over'].includes(r.phase))return;
    r.set={hidden:d.mode==='hidden',hints:d.hints==='0'?0:num(d.hints,1,3,2),choices:num(d.choices,2,5,3),rounds:num(d.rounds,1,10,3),time:num(d.time,30,180,80),level:['easy','medium','hard','mixed'].includes(d.level)?d.level:'mixed',
      custom:String(d.custom||'').slice(0,3000).split(',').map(w=>w.trim().toLowerCase().slice(0,30)).filter(Boolean)};
    r.players.forEach(q=>q.score=0);r.round=0;r.queue=[];next(r);
  });
  s.on('choose',i=>{if(p&&p.id===r.drawer&&r.phase==='choose'&&r.choices[i])begin(r,r.choices[i])});
  s.on('op',o=>{if(drawing()&&o&&r.ops.length<20000&&JSON.stringify(o).length<200){r.ops.push(o);r.redo=[];s.to(r.code).emit('op',o)}});
  s.on('undo',()=>{if(!drawing()||!r.ops.length)return;const id=r.ops.at(-1).s;(r.redo||=[]).push(r.ops.filter(o=>o.s===id));r.ops=r.ops.filter(o=>o.s!==id);io.to(r.code).emit('canvas',r.ops)});
  s.on('redo',()=>{if(drawing()&&r.redo?.length){r.ops.push(...r.redo.pop());io.to(r.code).emit('canvas',r.ops)}});
  s.on('skip',()=>{if(host()&&['choose','draw'].includes(r.phase))reveal(r)});
  s.on('end',()=>{if(!host()||r.phase==='lobby')return;r.phase='lobby';r.drawer=null;r.word='';r.ops=[];io.to(r.code).emit('canvas',[]);state(r)});
  s.on('clear',()=>{if(drawing()){r.ops=[];io.to(r.code).emit('canvas',[])}});
  s.on('kick',id=>{
    if(!host()||id===p.id)return;const q=r.players.find(x=>x.id===id);if(!q)return;
    r.players=r.players.filter(x=>x!==q);(r.banned||=new Set()).add(q.token);const k=io.sockets.sockets.get(q.sid);k?.emit('kicked');k?.disconnect(true);state(r);
  });
  let lastChat=0;
  s.on('chat',t=>{
    if(!p||!r.players.includes(p)||Date.now()-lastChat<400)return;lastChat=Date.now();
    t=String(t).trim().slice(0,100);if(!t)return;
    const insiders=r.players.filter(q=>q.sid&&(q.id===r.drawer||r.guessed.has(q.id))).map(q=>q.sid);
    if(r.phase==='draw'){
      if(p.id===r.drawer||r.guessed.has(p.id))return say(r,`${p.name}: ${t}`,'good',insiders);
      const g=t.toLowerCase(),w=r.word;
      if(g===w){
        p.streak=(p.streak||0)+1;const bonus=(r.guessed.size?0:30)+Math.min(p.streak-1,3)*20;r.guessed.add(p.id);const pts=bonus+50+Math.round(250*(r.end-Date.now())/(r.set.time*1000));p.score+=pts;r.gain[p.id]=pts;
        const d=r.players.find(q=>q.id===r.drawer);if(d){d.score+=50;r.gain[d.id]=(r.gain[d.id]||0)+50}
        say(r,`${p.name} guessed the word!`,'good');
        if(online(r).every(q=>q.id===r.drawer||r.guessed.has(q.id)))reveal(r);else state(r);
        return;
      }
      if(g.includes(w))return say(r,'Not sent: it contains the word.','close',[s.id]);
      const diff=[...w].filter((c,i)=>c!==g[i]).length;
      if(g.length===w.length&&diff===1||Math.abs(g.length-w.length)===1&&(w.startsWith(g)||g.startsWith(w)))return say(r,`“${t}” is very close!`,'close',[s.id]);
    }
    say(r,`${p.name}: ${t}`,'msg');
  });
  let lastReact=0;
  s.on('react',e=>{if(p&&p.id!==r.drawer&&r.phase==='draw'&&['👍','👎','😂','🔥','😮'].includes(e)&&Date.now()-lastReact>800){lastReact=Date.now();io.to(r.code).emit('react',{e,name:p.name})}});
  s.on('disconnect',()=>{
    if(!p||p.sid!==s.id)return;p.sid=null;
    if(!online(r).length)r.empty=Date.now();
    if(r.host===p.id)r.host=online(r)[0]?.id||p.id;
    if(r.drawer===p.id&&['choose','draw'].includes(r.phase)){const turn=r.turn;say(r,'Waiting 15 s for the artist to return');setTimeout(()=>{if(r.turn===turn&&!p.sid&&['choose','draw'].includes(r.phase))reveal(r)},15000)}
    say(r,`${p.name} left`);state(r);
    if(r.phase==='draw'&&r.guessed.size&&online(r).every(q=>q.id===r.drawer||r.guessed.has(q.id)))reveal(r);
  });
});
srv.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
