// farm.js — Sistema simples de farm RPG

const { loadDB, saveDB, getUser, updateUser } = require("../../database/db.js");

// Opções de farm
const FARM_LIST = [
  { id: "floresta", nome: "Explorar a Floresta Sombria", tempo: 3 * 60 * 1000, recompensa: 120 },
  { id: "mina", nome: "Minerar na Caverna Antiga", tempo: 5 * 60 * 1000, recompensa: 200 },
  { id: "pantano", nome: "Caçar no Pântano Enevoado", tempo: 7 * 60 * 1000, recompensa: 350 }
];

// Inicia o farm
function iniciarFarm(userId) {
  const user = getUser(userId);

  // Verificar se já está farmando
  if (user.farm && user.farm.fim > Date.now()) {
    return `⛏️ Você já está farmando: *${user.farm.nome}*\n⏳ Conclusão: ${new Date(user.farm.fim).toLocaleTimeString()}`;
  }

  // Escolher farm aleatório
  const escolha = FARM_LIST[Math.floor(Math.random() * FARM_LIST.length)];

  updateUser(userId, {
    farm: {
      id: escolha.id,
      nome: escolha.nome,
      recompensa: escolha.recompensa,
      fim: Date.now() + escolha.tempo
    }
  });

  return `🗺️ *MISSÃO DE FARM INICIADA!*\n\n📌 Tarefa: *${escolha.nome}*\n⏳ Tempo estimado: ${escolha.tempo / 60000} minutos\n💰 Recompensa: ${escolha.recompensa}`;
}

// Verifica se o farm terminou
function concluirFarm(userId) {
  const user = getUser(userId);

  if (!user.farm) return "❌ Você não está farmando agora.";
  if (Date.now() < user.farm.fim) return "⏳ Sua missão de farm ainda está em andamento.";

  // Recompensa
  user.saldo += user.farm.recompensa;

  const nome = user.farm.nome;
  const recompensa = user.farm.recompensa;

  updateUser(userId, {
    saldo: user.saldo,
    farm: null
  });

  return `🎉 *FARM CONCLUÍDO!*\n\n📌 Tarefa finalizada: *${nome}*\n💰 Você recebeu: *${recompensa}*`;
}

module.exports = { iniciarFarm, concluirFarm };
