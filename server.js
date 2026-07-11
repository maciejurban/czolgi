// ================================================================
//  TANK 1990 — EKSTRAKLASA  •  serwer multiplayer (autorytatywny)
//  Express serwuje /public, Socket.IO obsługuje pokoje + stan gry.
// ================================================================
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

// --- lista klubów (musi zgadzać się z klientem: te same indeksy) ---
const CLUB_COUNT = 12;

// --- stałe świata ---
const N = 13, T = 32;
const DIRS = [[0,-1],[0,1],[1,0],[-1,0]]; // up down right left
const E = { EMPTY:0, BRICK:1, STEEL:2, GRASS:3, BASE_ME:8, BASE_FOE:9 };
const SPEED = 2.4, BSPEED = 7, COOL = 22;
const TICK = 33; // ~30 fps

const rooms = {}; // code -> room

function code4(){
  const c = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s=""; for(let i=0;i<4;i++) s+=c[Math.floor(Math.random()*c.length)];
  return rooms[s] ? code4() : s;
}

function buildMap(){
  const map = Array.from({length:N},()=>Array(N).fill(E.EMPTY));
  const lay = [
    "..#..#.#..#..",".##..#.#..##.",".#...#.#...#.",".#.##...##.#.",
    ".....#.#.....","##.#.....#.##","...#.###.#...","##.#.....#.##",
    ".....#.#.....",".#.##...##.#.",".#...#.#...#.",".##..#.#..##.","..#..#.#..#..",
  ];
  for(let r=0;r<N;r++)for(let c=0;c<N;c++) if(lay[r][c]==='#') map[r][c]=E.BRICK;
  map[6][0]=E.STEEL; map[6][12]=E.STEEL; map[6][6]=E.STEEL;
  [[3,0],[3,12],[9,0],[9,12],[6,3],[6,9]].forEach(([r,c])=>{ if(map[r][c]===E.EMPTY) map[r][c]=E.GRASS; });
  map[12][6]=E.BASE_ME; map[0][6]=E.BASE_FOE;
  [[12,5],[11,5],[11,6],[11,7],[12,7]].forEach(([r,c])=>map[r][c]=E.BRICK);
  [[0,5],[1,5],[1,6],[1,7],[0,7]].forEach(([r,c])=>map[r][c]=E.BRICK);
  return map;
}
function newTank(isP1){
  return { x:(isP1?1:11)*T, y:(isP1?12:0)*T, d:isP1?0:1, cool:0, alive:true, lives:3, respawn:0, blink:60, p1:isP1 };
}

function startMatch(room){
  room.map = buildMap();
  room.tanks = { p1:newTank(true), p2:newTank(false) };
  room.bullets = [];
  room.sparks = [];
  room.over = false;
  room.winner = null;
  room.inputs = { p1:{}, p2:{} };
  if(!room.loop) room.loop = setInterval(()=>step(room), TICK);
}

function blocked(map, tanks, self, px, py){
  if(px<0||py<0||px>N*T-T||py>N*T-T) return true;
  const pts=[[px+1,py+1],[px+T-2,py+1],[px+1,py+T-2],[px+T-2,py+T-2]];
  for(const [x,y] of pts){
    const v=map[Math.floor(y/T)][Math.floor(x/T)];
    if(v===E.BRICK||v===E.STEEL||v===E.BASE_ME||v===E.BASE_FOE) return true;
  }
  const o = self==='p1' ? tanks.p2 : tanks.p1;
  if(o.alive && Math.abs(px-o.x)<T-2 && Math.abs(py-o.y)<T-2) return true;
  return false;
}
function snap(v){ const g=T/4, m=((v%g)+g)%g; return m<g/2 ? v-m : v+(g-m); }
function moveTank(map, tanks, key, d){
  const t=tanks[key];
  if(t.d!==d && (t.d<2)!==(d<2)){ t.x=snap(t.x); t.y=snap(t.y); }
  t.d=d;
  const nx=t.x+DIRS[d][0]*SPEED, ny=t.y+DIRS[d][1]*SPEED;
  if(!blocked(map, tanks, key, nx, ny)){ t.x=nx; t.y=ny; }
}
function shoot(room, key){
  const t=room.tanks[key];
  if(!t.alive || t.cool>0) return;
  t.cool=COOL;
  room.bullets.push({ x:t.x+T/2, y:t.y+T/2, d:t.d, o:key });
}
function boom(room,x,y,big){ room.sparks.push({x:Math.round(x),y:Math.round(y),big:!!big,f:0}); }

function killTank(room, key){
  const t=room.tanks[key];
  t.alive=false; t.lives--; boom(room,t.x+T/2,t.y+T/2,true);
  if(t.lives<=0){ endMatch(room, key==='p2'); return; } // p2 zginął => wygrywa p1
  t.respawn=70;
}
function respawn(t){
  t.x=(t.p1?1:11)*T; t.y=(t.p1?12:0)*T; t.d=(t.p1?0:1);
  t.alive=true; t.blink=60;
}
function endMatch(room, p1wins){
  room.over=true; room.winner = p1wins ? 'p1' : 'p2';
}

function step(room){
  if(room.over){ broadcast(room); return; }
  const { map, tanks, inputs } = room;

  for(const key of ['p1','p2']){
    const t=tanks[key], inp=inputs[key]||{};
    if(t.alive){
      if(inp.up) moveTank(map,tanks,key,0);
      else if(inp.down) moveTank(map,tanks,key,1);
      else if(inp.right) moveTank(map,tanks,key,2);
      else if(inp.left) moveTank(map,tanks,key,3);
      if(inp.fire) shoot(room,key);
    } else if(t.respawn>0 && --t.respawn===0) respawn(t);
    if(t.cool>0) t.cool--;
    if(t.blink>0) t.blink--;
  }

  // pociski
  const b=room.bullets;
  for(let i=b.length-1;i>=0;i--){
    const p=b[i];
    p.x+=DIRS[p.d][0]*BSPEED; p.y+=DIRS[p.d][1]*BSPEED;
    if(p.x<0||p.y<0||p.x>N*T||p.y>N*T){ b.splice(i,1); continue; }
    const r=Math.floor(p.y/T), c=Math.floor(p.x/T);
    const v=(map[r]!==undefined)?map[r][c]:E.STEEL;
    if(v===E.BRICK){ map[r][c]=E.EMPTY; boom(room,p.x,p.y); b.splice(i,1); continue; }
    if(v===E.STEEL){ boom(room,p.x,p.y); b.splice(i,1); continue; }
    if(v===E.BASE_ME){ map[r][c]=E.EMPTY; boom(room,c*T+T/2,r*T+T/2,true); endMatch(room,false); return; }
    if(v===E.BASE_FOE){ map[r][c]=E.EMPTY; boom(room,c*T+T/2,r*T+T/2,true); endMatch(room,true); return; }
    // pocisk vs pocisk
    let hit=false;
    for(let j=b.length-1;j>=0;j--){
      if(i===j) continue;
      const q=b[j];
      if(q.o!==p.o && Math.abs(p.x-q.x)<7 && Math.abs(p.y-q.y)<7){
        boom(room,p.x,p.y);
        b.splice(Math.max(i,j),1); b.splice(Math.min(i,j),1);
        i--; hit=true; break;
      }
    }
    if(hit) continue;
    // pocisk vs czołg
    const tgtKey = p.o==='p1' ? 'p2' : 'p1';
    const tgt = tanks[tgtKey];
    if(tgt.alive && tgt.blink<=0 && p.x>tgt.x+2 && p.x<tgt.x+T-2 && p.y>tgt.y+2 && p.y<tgt.y+T-2){
      b.splice(i,1); killTank(room,tgtKey);
    }
  }

  // starzenie iskier (klient je i tak animuje po fladze)
  room.sparks.forEach(s=>s.f++);
  room.sparks = room.sparks.filter(s=> s.f < (s.big?16:9));

  broadcast(room);
}

function snapshot(room){
  return {
    map: room.map,
    tanks: room.tanks,
    bullets: room.bullets,
    sparks: room.sparks,
    over: room.over,
    winner: room.winner,
    clubs: room.clubs, // {p1:idx, p2:idx}
  };
}
function broadcast(room){
  io.to(room.code).emit("state", snapshot(room));
}

// ---------------- Socket.IO ----------------
io.on("connection", (socket)=>{

  socket.on("createRoom", ({club})=>{
    const code = code4();
    rooms[code] = {
      code,
      players: { p1: socket.id, p2: null },
      clubs:   { p1: club|0,  p2: null },
      map:null, tanks:null, bullets:[], sparks:[], inputs:{p1:{},p2:{}},
      over:false, winner:null, loop:null,
    };
    socket.join(code);
    socket.data = { code, seat:"p1" };
    socket.emit("roomCreated", { code, seat:"p1" });
    io.to(code).emit("lobby", lobbyInfo(rooms[code]));
  });

  socket.on("joinRoom", ({code, club})=>{
    code = (code||"").toUpperCase().trim();
    const room = rooms[code];
    if(!room){ socket.emit("errorMsg","Nie ma takiego pokoju."); return; }
    if(room.players.p2){ socket.emit("errorMsg","Pokój jest pełny."); return; }
    if((club|0)===room.clubs.p1) { /* pozwalamy na ten sam klub, ale ostrzeżenie po stronie klienta */ }
    room.players.p2 = socket.id;
    room.clubs.p2 = club|0;
    socket.join(code);
    socket.data = { code, seat:"p2" };
    socket.emit("roomJoined", { code, seat:"p2" });
    io.to(code).emit("lobby", lobbyInfo(room));
    // obaj są — start
    startMatch(room);
    io.to(code).emit("matchStart", { clubs:room.clubs });
  });

  socket.on("input", (inp)=>{
    const d=socket.data; if(!d) return;
    const room=rooms[d.code]; if(!room||!room.inputs) return;
    room.inputs[d.seat] = inp || {};
  });

  socket.on("rematch", ()=>{
    const d=socket.data; if(!d) return;
    const room=rooms[d.code]; if(!room) return;
    if(room.players.p1 && room.players.p2){
      startMatch(room);
      io.to(room.code).emit("matchStart", { clubs:room.clubs });
    }
  });

  socket.on("disconnect", ()=>{
    const d=socket.data; if(!d) return;
    const room=rooms[d.code]; if(!room) return;
    io.to(room.code).emit("opponentLeft");
    if(room.loop) clearInterval(room.loop);
    delete rooms[room.code];
  });
});

function lobbyInfo(room){
  return { code:room.code, p1:room.clubs.p1, p2:room.clubs.p2, full: !!room.players.p2 };
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log("Tank Ekstraklasa online na porcie "+PORT));
