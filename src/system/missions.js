// missions.js
// Sistema de missões com timers e implicações aleatórias
// Estrutura modular para ser usada pelo events.js e comandos

const db = require('../../database/db');
const fs = require('fs');

// Função utilitária para salvar DB
function saveDB() {
  fs.writeFileSync('../../database/db', JSON.stringify(db, null, 2));
}

// Lista de missões simples (pode expandir depois)
const MISSIONS = [
  {
    id: 'cacar_javalis',
    nome: 'Caçar 5 Javalís',
    duracao: 10 * 60 * 1000, // 10 minutos em ms
    implicacoes: ["Um goblin apareceu!", "Você caiu em uma armadilha!", "Um bicho desconhecido te observou..."]
  },
  {
    id: 'minerar_ferro',
    nome: 'Minerar 10 unidades de Ferro',
    duracao: 8 * 60 * 1000,
    implicacoes: ["Um slime tenta te atacar!", "A picareta ameaça quebrar!", "Um morcego te assustou e quase te fez cair"]
  },
];

// Função para pegar missão aleatória
function gerarMissao() {
  return MISSIONS[Math.floor(Math.random() * MISSIONS.length)];
}

// Iniciar missão
function iniciarMissao(userId) {
  const missao = gerarMissao();

  db.missoes = db.missoes || {};
  db.missoes[userId] = {
    id: missao.id,
    nome: missao.nome,
    fim: Date.now() + missao.duracao,
    implicacao: null,
    implicacaoLimite: null,
  };

  saveDB();
  return missao;
}

// Iniciar implicação durante a missão
function gerarImplicacao(userId) {
  const data = db.missoes[userId];
  if (!data) return null;

  const missao = MISSIONS.find(m => m.id === data.id);
  if (!missao) return null;

  const texto = missao.implicacoes[Math.floor(Math.random() * missao.implicacoes.length)];

  data.implicacao = texto;
  data.implicacaoLimite = Date.now() + 5 * 60 * 1000; // 5 minutos para reagir

  saveDB();
  return texto;
}

// Verificar conclusão ou falha
function verificarMissao(userId) {
  const data = db.missoes[userId];
  if (!data) return { status: 'nenhuma' };

  // Se existe implicação ativa
  if (data.implicacao) {
    if (Date.now() > data.implicacaoLimite) {
      delete db.missoes[userId];
      saveDB();
      return { status: 'falhou_implicacao' };
    }
    return { status: 'implicacao', texto: data.implicacao };
  }

  // Se a missão terminou
  if (Date.now() >= data.fim) {
    delete db.missoes[userId];
    saveDB();
    return { status: 'concluida' };
  }

  return { status: 'andamento' };
}

// Resolver implicação (ex: usuário usa /atacar)
function resolverImplicacao(userId) {
  const data = db.missoes[userId];
  if (!data || !data.implicacao) return false;

  data.implicacao = null;
  data.implicacaoLimite = null;

  saveDB();
  return true;
}

module.exports = {
  iniciarMissao,
  gerarImplicacao,
  verificarMissao,
  resolverImplicacao,
};
