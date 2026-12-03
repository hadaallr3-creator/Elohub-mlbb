require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const helmet = require("helmet");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.dirname(process.env.DATABASE_FILE || "./data/elohub.sqlite");
fs.mkdirSync(DATA_DIR, { recursive: true });

if (!process.env.SESSION_SECRET || !process.env.ADMIN_KEY) {
  console.error("Set SESSION_SECRET and ADMIN_KEY in .env before starting.");
  process.exit(1);
}

const db = new Database(process.env.DATABASE_FILE || "./data/elohub.sqlite");
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nickname TEXT NOT NULL,
  game_id TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL,
  elo INTEGER NOT NULL DEFAULT 1000,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS queue (
  player_id INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'awaiting_admin',
  result TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at TEXT
);
CREATE TABLE IF NOT EXISTS match_players (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id),
  team TEXT NOT NULL CHECK(team IN ('A','B')),
  elo_before INTEGER NOT NULL,
  elo_change INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(match_id, player_id)
);
`);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: DATA_DIR }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7 * 24 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));

const ROLES = ["EXP", "Gold", "Mid", "Jungle", "Roam"];
const getPlayer = db.prepare("SELECT id,nickname,game_id AS gameId,role,elo,wins,losses FROM players WHERE id=?");
const queuedPlayers = db.prepare(`
 SELECT p.id,p.nickname,p.game_id AS gameId,p.role,p.elo
 FROM queue q JOIN players p ON p.id=q.player_id
 ORDER BY q.joined_at ASC
`);

function requirePlayer(req, res, next) {
  if (!req.session.playerId) return res.status(401).json({ error: "Эхлээд nickname болон MLBB ID-аар нэвтэрнэ үү." });
  const player = getPlayer.get(req.session.playerId);
  if (!player) return res.status(401).json({ error: "Тоглогч олдсонгүй. Дахин нэвтэрнэ үү." });
  req.player = player;
  next();
}
function requireAdmin(req, res, next) {
  const key = req.get("x-admin-key");
  if (!key || key !== process.env.ADMIN_KEY) return res.status(403).json({ error: "Admin эрх шаардлагатай." });
  next();
}
function publicMatch(matchId) {
  const match = db.prepare("SELECT id,status,result,created_at AS createdAt FROM matches WHERE id=?").get(matchId);
  if (!match) return null;
  const members = db.prepare(`
    SELECT p.id,p.nickname,p.game_id AS gameId,p.role,p.elo,
           mp.team,mp.elo_before AS eloBefore,mp.elo_change AS eloChange
    FROM match_players mp JOIN players p ON p.id=mp.player_id
    WHERE mp.match_id=? ORDER BY mp.team,p.nickname
  `).all(matchId);
  return { ...match, teams: { A: members.filter(x => x.team === "A"), B: members.filter(x => x.team === "B") } };
}

// Make two five-player teams with similar total ELO, while spreading roles when possible.
function balancedTeams(players) {
  const sorted = [...players].sort((a,b) => b.elo - a.elo);
  const A = [], B = [];
  let sumA = 0, sumB = 0;
  for (const p of sorted) {
    const rolesA = new Set(A.map(x => x.role));
    const rolesB = new Set(B.map(x => x.role));
    const scoreA = sumA + p.elo + (rolesA.has(p.role) ? 180 : 0);
    const scoreB = sumB + p.elo + (rolesB.has(p.role) ? 180 : 0);
    if (A.length < 5 && (B.length >= 5 || scoreA <= scoreB)) {
      A.push(p); sumA += p.elo;
    } else {
      B.push(p); sumB += p.elo;
    }
  }
  // Swap players if it reduces the ELO gap; role penalties are secondary.
  let improved = true;
  while (improved) {
    improved = false;
    const current = Math.abs(sumA - sumB);
    for (let i=0;i<A.length && !improved;i++) {
      for (let j=0;j<B.length;j++) {
        const next = Math.abs((sumA-A[i].elo+B[j].elo) - (sumB-B[j].elo+A[i].elo));
        if (next < current) {
          const a=A[i], b=B[j];
          A[i]=b; B[j]=a; sumA += b.elo-a.elo; sumB += a.elo-b.elo;
          improved=true; break;
        }
      }
    }
  }
  return { A, B };
}

function createMatchesFromQueue() {
  const members = queuedPlayers.all();
  if (members.length < 10) return [];
  const created = [];
  // Process one group of ten at a time; keep excess players queued.
  while (queuedPlayers.all().length >= 10) {
    const batch = queuedPlayers.all().slice(0,10);
    const teams = balancedTeams(batch);
    const create = db.transaction(() => {
      const info = db.prepare("INSERT INTO matches(status) VALUES('awaiting_admin')").run();
      const matchId = Number(info.lastInsertRowid);
      const insert = db.prepare("INSERT INTO match_players(match_id,player_id,team,elo_before) VALUES(?,?,?,?)");
      for (const p of teams.A) insert.run(matchId,p.id,"A",p.elo);
      for (const p of teams.B) insert.run(matchId,p.id,"B",p.elo);
      const remove = db.prepare("DELETE FROM queue WHERE player_id=?");
      for (const p of batch) remove.run(p.id);
      return matchId;
    });
    created.push(create());
  }
  return created;
}

app.post("/api/login", (req,res) => {
  const nickname = String(req.body.nickname || "").trim();
  const gameId = String(req.body.gameId || "").trim();
  const role = String(req.body.role || "");
  if (nickname.length < 2 || nickname.length > 20) return res.status(400).json({error:"Nickname 2-20 тэмдэгт байна."});
  if (!/^[0-9]{5,20}$/.test(gameId)) return res.status(400).json({error:"MLBB ID 5-20 оронтой тоо байх ёстой."});
  if (!ROLES.includes(role)) return res.status(400).json({error:"Role буруу байна."});
  let player = db.prepare("SELECT id FROM players WHERE game_id=?").get(gameId);
  if (player) {
    db.prepare("UPDATE players SET nickname=?,role=? WHERE id=?").run(nickname,role,player.id);
  } else {
    const result = db.prepare("INSERT INTO players(nickname,game_id,role) VALUES(?,?,?)").run(nickname,gameId,role);
    player = { id: Number(result.lastInsertRowid) };
  }
  req.session.playerId = player.id;
  res.json({ player: getPlayer.get(player.id) });
});
app.post("/api/logout", (req,res) => { req.session.destroy(() => res.json({ok:true})); });
app.get("/api/me", requirePlayer, (req,res) => res.json({player:req.player}));
app.get("/api/leaderboard", (req,res) => {
  res.json(db.prepare("SELECT nickname,game_id AS gameId,role,elo,wins,losses FROM players ORDER BY elo DESC,wins DESC LIMIT 100").all());
});
app.get("/api/queue", requirePlayer, (req,res) => {
  const count = db.prepare("SELECT COUNT(*) AS n FROM queue").get().n;
  const queued = db.prepare("SELECT 1 FROM queue WHERE player_id=?").get(req.player.id);
  const active = db.prepare(`
    SELECT m.id,m.status FROM matches m JOIN match_players mp ON mp.match_id=m.id
    WHERE mp.player_id=? AND m.status='awaiting_admin' ORDER BY m.id DESC LIMIT 1
  `).get(req.player.id);
  res.json({inQueue:!!queued,queueCount:count,matchId:active?.id || null});
});
app.post("/api/queue/join", requirePlayer, (req,res) => {
  const active = db.prepare(`
    SELECT m.id FROM matches m JOIN match_players mp ON mp.match_id=m.id
    WHERE mp.player_id=? AND m.status='awaiting_admin' LIMIT 1
  `).get(req.player.id);
  if (active) return res.status(409).json({error:"Танд баталгаажуулалт хүлээж буй match байна."});
  db.prepare("INSERT OR IGNORE INTO queue(player_id) VALUES(?)").run(req.player.id);
  const matches = createMatchesFromQueue();
  res.json({ok:true,createdMatches:matches,queueCount:db.prepare("SELECT COUNT(*) AS n FROM queue").get().n});
});
app.post("/api/queue/leave", requirePlayer, (req,res) => {
  db.prepare("DELETE FROM queue WHERE player_id=?").run(req.player.id);
  res.json({ok:true});
});
app.get("/api/matches/mine", requirePlayer, (req,res) => {
  const ids = db.prepare(`
    SELECT m.id FROM matches m JOIN match_players mp ON mp.match_id=m.id
    WHERE mp.player_id=? ORDER BY m.id DESC LIMIT 20
  `).all(req.player.id);
  res.json(ids.map(x=>publicMatch(x.id)));
});
app.get("/api/admin/matches", requireAdmin, (req,res) => {
  const ids = db.prepare("SELECT id FROM matches WHERE status='awaiting_admin' ORDER BY id").all();
  res.json(ids.map(x=>publicMatch(x.id)));
});
app.post("/api/admin/matches/:id/result", requireAdmin, (req,res) => {
  const id = Number(req.params.id);
  const winner = req.body.winner;
  if (!Number.isInteger(id) || !["A","B"].includes(winner)) return res.status(400).json({error:"Match эсвэл winner буруу байна."});
  const match = db.prepare("SELECT id,status FROM matches WHERE id=?").get(id);
  if (!match || match.status !== "awaiting_admin") return res.status(409).json({error:"Match олдсонгүй эсвэл аль хэдийн шийдэгдсэн."});
  const rows = db.prepare("SELECT player_id,team,elo_before FROM match_players WHERE match_id=?").all(id);
  if (rows.length !== 10) return res.status(409).json({error:"Match-д 10 тоглогч бүрэн алга."});
  const avgA = rows.filter(x=>x.team==="A").reduce((s,x)=>s+x.elo_before,0)/5;
  const avgB = rows.filter(x=>x.team==="B").reduce((s,x)=>s+x.elo_before,0)/5;
  const expectedA = 1/(1+Math.pow(10,(avgB-avgA)/400));
  const scoreA = winner === "A" ? 1 : 0;
  const deltaA = Math.round(32*(scoreA-expectedA));
  const deltaB = -deltaA;
  const tx = db.transaction(() => {
    const updatePlayer = db.prepare("UPDATE players SET elo=MAX(0,elo+?),wins=wins+?,losses=losses+? WHERE id=?");
    const updateMP = db.prepare("UPDATE match_players SET elo_change=? WHERE match_id=? AND player_id=?");
    for (const r of rows) {
      const change = r.team === "A" ? deltaA : deltaB;
      updatePlayer.run(change,r.team===winner?1:0,r.team===winner?0:1,r.player_id);
      updateMP.run(change,id,r.player_id);
    }
    db.prepare("UPDATE matches SET status='completed',result=?,approved_at=CURRENT_TIMESTAMP WHERE id=?").run(winner,id);
  });
  tx();
  res.json({ok:true,match:publicMatch(id)});
});
app.get("/api/admin/stats", requireAdmin, (req,res) => {
  res.json({
    players:db.prepare("SELECT COUNT(*) n FROM players").get().n,
    queued:db.prepare("SELECT COUNT(*) n FROM queue").get().n,
    matches:db.prepare("SELECT COUNT(*) n FROM matches").get().n,
    pending:db.prepare("SELECT COUNT(*) n FROM matches WHERE status='awaiting_admin'").get().n
  });
});

app.get("/health",(req,res)=>res.json({ok:true,service:"elohub-mlbb"}));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`ELOHUB MLBB running at http://localhost:${PORT}`));
