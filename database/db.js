const fs = require("fs");
const path = require("path");

const dbPath = path.join(__dirname, "users.json");
const groupsPath = path.join(__dirname, "groups.json");


// ------------------ BANCO USERS ------------------

function loadDB() {
  if (!fs.existsSync(dbPath)) return {};
  return JSON.parse(fs.readFileSync(dbPath));
}

function saveDB(db) {
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
}

function createDefaultUser(nome = "Usuário") {
  return {
    nome,
    saldo: 1000,
    registro: Date.now(),
    lastDaily: 0,
    vitorias: 0,
    derrotas: 0,
    apostaTotal: 0,
    preso: false,
    prisao_ate: 0,
    nextFuga: 0,
    lastChatReward: 0,
    pokemons: []
  };
}

function getUsers() {
  return loadDB();
}

function userExists(id) {
  const db = loadDB();
  return !!db[id];
}

function getUserSafe(id) {
  let db = loadDB();
  return db[id] || null;
}

/**
 * 🔥 Agora esta função cria o usuário automaticamente se não existir.
 */
function getUser(id, nome = "Usuário") {
  let db = loadDB();

  if (!db[id]) {
    db[id] = createDefaultUser(nome);
    saveDB(db);
  }

  return db[id];
}

function ensureUser(id, nome = "Usuário") {
  let db = loadDB();

  if (!db[id]) {
    db[id] = createDefaultUser(nome);
    saveDB(db);
  }
  return db[id];
}

function updateUser(id, data) {
  let db = loadDB();
  if (!db[id]) return false;

  db[id] = { ...db[id], ...data };
  saveDB(db);
  return true;
}

// db.js — substitua a função findUserByName existente por esta versão melhorada
function normalizeName(name) {
  return name
    .toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function findUserByName(name) {
  const db = loadDB();
  if (!name) return null;

  // se o usuário passou um número (id) diretamente, retorna imediato
  const digitsOnly = name.replace(/\D/g, "");
  if (digitsOnly && db[digitsOnly]) return digitsOnly;

  const target = normalizeName(name);

  // 1) match exato (nome completo)
  for (const id in db) {
    const nm = normalizeName(db[id].nome || "");
    if (nm === target) return id;
  }

  // 2) match por palavras (cada token do nome do usuário)
  const tokens = target.split(/\s+/).filter(Boolean);
  if (tokens.length > 0) {
    for (const id in db) {
      const nm = normalizeName(db[id].nome || "");
      const matchesAll = tokens.every(t => nm.includes(t));
      if (matchesAll) return id;
    }
  }

  // 3) match parcial (includes)
  for (const id in db) {
    const nm = normalizeName(db[id].nome || "");
    if (nm.includes(target)) return id;
  }

  return null;
}


// ------------------ BANCO GROUPS ------------------

function loadGroups() {
  if (!fs.existsSync(groupsPath)) return {};
  return JSON.parse(fs.readFileSync(groupsPath));
}

function saveGroups(groups) {
  fs.writeFileSync(groupsPath, JSON.stringify(groups, null, 2));
}

function markGroupInitialized(groupId) {
  const groups = loadGroups();
  groups[groupId] = { initialized: true };
  saveGroups(groups);
}

function isGroupInitialized(groupId) {
  const groups = loadGroups();
  return groups[groupId]?.initialized === true;
}

function registerGroupMembers(participants, groupId) {
  const groups = loadGroups();
  if (groups[groupId]?.initialized) return;

  let db = loadDB();

  for (const p of participants) {
    const id = p.id.split("@")[0];
    const nome = p.name || "Usuário";

    if (!db[id]) {
      db[id] = createDefaultUser(nome);
    }
  }

  saveDB(db);

  groups[groupId] = { initialized: true };
  saveGroups(groups);
}


// ---------------------------------------------------

module.exports = {
  loadDB,
  saveDB,
  getUser,
  getUserSafe,
  userExists,
  updateUser,
  registerGroupMembers,
  isGroupInitialized,
  markGroupInitialized,
  ensureUser,
  findUserByName,
  getUsers,
};
