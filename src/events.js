// libs externas
const qrcode = require("qrcode-terminal");
const mime = require("mime-types");
const { loadDB, saveDB } = require("../database/db");
const { downloadMediaMessage } = require("@adiwajshing/baileys");
const fetch = (...args) => import("node-fetch").then(({default: fetch}) => fetch(...args));

const wildBattles = {};
const pvp = {};



//pegar golpes


async function getMovesFromAPI(pokemonName, level) {
    try {
        const res = await fetch(`https://pokeapi.co/api/v2/pokemon/${pokemonName.toLowerCase()}`);
        const data = await res.json();

        // Filtrar só golpes aprendidos por level-up
        let aprendidos = data.moves
            .map(m => {
                const nivel = m.version_group_details
                    .filter(v => v.move_learn_method.name === "level-up")
                    .map(v => v.level_learned_at)
                    .sort((a, b) => b - a)[0] || 0;

                return {
                    nome: m.move.name,
                    nivel
                };
            })
            .filter(m => m.nivel <= level && m.nivel > 0);

        // Ordenar por nível do golpe
        aprendidos = aprendidos.sort((a, b) => b.nivel - a.nivel);

        return aprendidos.slice(0, 4); // só 4 golpes
    } catch (e) {
        console.log("Erro ao pegar golpes:", e);
        return [];
    }
}

// =========================================================
// 1. FUNÇÃO BÁSICA DE CÁLCULO DE DANO (Para uso no /atacar)
// =========================================================
const calcularDano = (atacante, golpe) => {
    // Fórmula básica e simplificada: 
    // Dano = (Potência do Golpe + Nível do Atacante) * Fator_Base
    const fatorBase = 2; // Você pode ajustar este número
    return Math.floor((golpe.power || 1) + atacante.level * fatorBase);
};



// Cooldown para evitar spam
const cooldown = new Map();
const COOLDOWN_TIME = 3000; // 3 segundos
// armazenará todas as batalhas ativas
const battles = {};


//cooldown poke
const cooldownPoke = {}; // { userId: timestamp }


setInterval(() => {
    const now = Date.now();
    for (const [id, expires] of cooldown.entries()) {
        if (now >= expires) cooldown.delete(id);
    }
}, 5000);

const fs = require("fs");
const path = require("path");

const POKE_CACHE_FILE = path.join(__dirname, "..", "pokemonCache.json");
if (!fs.existsSync(POKE_CACHE_FILE)) fs.writeFileSync(POKE_CACHE_FILE, "{}");

function loadPokeCache() {
    try {
        return JSON.parse(fs.readFileSync(POKE_CACHE_FILE));
    } catch {
        return {};
    }
}

function savePokeCache(data) {
    fs.writeFileSync(POKE_CACHE_FILE, JSON.stringify(data, null, 2));
}





// Extrai o número puro de vários tipos de JID/strings que o WhatsApp pode enviar.
// Retorna string com só dígitos (ex: "558598630666") ou null se não encontrar.
function extractNumberFromJid(jidOrMaybe, msg) {
  if (!jidOrMaybe && !msg) return null;

  // 1) Se houver participant no contexto (forma mais confiável em grupos/menções)
  try {
    const part = msg?.message?.extendedTextMessage?.contextInfo?.participant;
    if (part && typeof part === "string") {
      const p = part.split("@")[0];
      const m = p.match(/\d{5,20}/);
      if (m) return m[0];
    }
  } catch (e) { /* ignore */ }

  // 2) Se jidOrMaybe for algo como '551199999999@s.whatsapp.net' ou '551199999999-123@g.us'
  if (typeof jidOrMaybe === "string") {
    // tenta primeiro extrair a parte antes do @
    const beforeAt = jidOrMaybe.split("@")[0];
    const m1 = beforeAt.match(/\d{5,20}/);
    if (m1) return m1[0];

    // se não, procura qualquer sequência longa de dígitos na string
    const m2 = jidOrMaybe.match(/\d{5,20}/);
    if (m2) return m2[0];
  }

  // 3) fallback: se msg.key.participant (quem enviou) estiver disponível e for o alvo
  try {
    const keyPart = msg?.key?.participant;
    if (keyPart) {
      const p = keyPart.split("@")[0];
      const m = p.match(/\d{5,20}/);
      if (m) return m[0];
    }
  } catch (e) { /* ignore */ }

  return null;
}

// libs node
const raiz = require("../root");


//baileys
const { DisconnectReason } = require("baileys");

// configurações
const processedMessages = new Set();
const { processResponse } = require("./utils/waitMessage");

// debugar eventos
const { eventsAudit } = require("./utils/auditEvents");

function safeSendMediaImage(sock, jid, filePath, caption) {
  // função auxiliar para enviar imagem com checagens
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      console.log("⚠️ safeSendMediaImage: arquivo não encontrado:", filePath);
      return sock.sendMessage(jid, { text: caption || "✅" });
    }
    const buffer = fs.readFileSync(filePath);
    if (!buffer || buffer.length === 0) {
      console.log("⚠️ safeSendMediaImage: buffer vazio:", filePath);
      return sock.sendMessage(jid, { text: caption || "✅" });
    }
    return sock.sendMessage(jid, { image: buffer, caption: caption || "" });
  } catch (e) {
    console.error("Erro em safeSendMediaImage:", e);
    return sock.sendMessage(jid, { text: caption || "✅" });
  }
}

const encontros = {}; 

function eventsConfig(sock, saveCreds) {
  // eventsAudit(sock);

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type === "notify" || type === "append") {
      for (const msg of messages) {
        // envolve cada mensagem em try/catch para evitar crash total
        try {
          // propriedades
          const idMensagem = msg.key.id;
          const text = (
            msg.message?.conversation ||
            msg.message?.extendedTextMessage?.text ||
            ""
          )
            .trim()
            .toLowerCase();
          const from = msg.key.remoteJid;
          let nome = msg.pushName || "Usuário";
          const fromMe = msg.key.fromMe;
          const idUnico = msg.key.participant;

          // verifica se a mensagem já foi processada
          if (processedMessages.has(idMensagem)) continue;
          processedMessages.add(idMensagem);

          // verifica se a mensagem é de um grupo
          let number;
          if (msg.key.participant) {
            // fallback robusto para extrair número do participant
            const part = (msg.key.participantAlt || msg.key.participant);
            number = (part && part.split ? part.split("@")[0] : undefined) || undefined;
          } else if (msg.key.remoteJid && msg.key.remoteJid.includes("@")) {
            number = msg.key.remoteJid.split("@")[0];
          }

          // se não conseguiu extrair number, tenta extrair pelo sender no próprio msg.key
          if (!number && msg.key && msg.key.participant) {
            number = msg.key.participant.split("@")[0];
          }

          // verifica se o texto da mensagem é válido
          if (!text || !from) continue;
          console.log(`${number}: ${text}`);

          // importar banco de dados
          const { getUser, getUsers, getUserSafe, updateUser, findUserByName, loadDB: loadDBLocal, saveDB: saveDBLocal } = require("../database/db");


          // após: const { getUser, updateUser, ... } = require("../database/db");
function saveUser(id, data) {
  // retorna o resultado do updateUser (true/false)
  return updateUser(id, data);
}
          // garantir que o usuário exista no banco (passando o nome para preencher corretamente)
          const userData = getUser(number, nome);

          // garantir campos padrão caso não existam (compatibilidade retroativa)
          if (typeof userData.preso === "undefined") userData.preso = false;
          if (typeof userData.prisao_ate === "undefined") userData.prisao_ate = 0;
          if (typeof userData.nextFuga === "undefined") userData.nextFuga = 0;

          // salvar/atualizar o nome no banco
          if (userData.nome !== nome) {
            updateUser(number, { nome: nome });
            userData.nome = nome;
          }

          // verifica se há resposta para a Promise
          const resolveu = processResponse(from, idUnico, text);
          if (resolveu) continue;

          // ---------------- BLOQUEIO GLOBAL PARA PRESOS ----------------
          // Permitir apenas: /menu, /saldo, /perfil, /fuga
          const agora = Date.now();
          if (userData.preso && agora < (userData.prisao_ate || 0)) {
            const allowedWhilePrisoned = ["/menu", "/saldo", "/perfil", "/fuga"];
            const isAllowed = allowedWhilePrisoned.some((cmd) =>
              cmd === text || text.startsWith(cmd + " ")
            );

            if (!isAllowed) {
              const restanteSegundos = Math.max(0, Math.ceil((userData.prisao_ate - agora) / 1000));
              const restanteMin = Math.ceil(restanteSegundos / 60);
             
              continue; // bloqueia execução de qualquer comando
            }
          } else if (userData.preso && agora >= (userData.prisao_ate || 0)) {
            // se o tempo acabou, libera automaticamente
            userData.preso = false;
            userData.prisao_ate = 0;
            updateUser(number, userData);
            await sock.sendMessage(from, {
              text: `✅ Você foi liberado da prisão! Pode jogar novamente.`
            });
            // continuar (não bloquear o comando que chamou)
          }
          const { registerGroupMembers, isGroupInitialized } = require("../database/db");

if (msg.key.remoteJid.endsWith("@g.us")) {
  const groupId = msg.key.remoteJid;

  if (!isGroupInitialized(groupId)) {
    const metadata = await sock.groupMetadata(groupId);

    const membros = metadata.participants.map(p => ({
      id: p.id,
      name: p.notify || p.id.split("@")[0]
    }));

    registerGroupMembers(membros, groupId);

    console.log(`Perfis criados automaticamente para o grupo: ${groupId}`);
  }
}

// ------- SISTEMA DE COOLDOWN (USANDO number) ------- //
if (cooldown.has(number)) {
    const expires = cooldown.get(number);

    if (Date.now() < expires) {
        // Usuário ainda em cooldown → NÃO responde
        return; 
    }
}

// aplica o cooldown
cooldown.set(number, Date.now() + COOLDOWN_TIME);


async function updatePokemonMoves(userId, pokemonId) {
    const user = getUser(userId);
    if (!user) return false;

    const poke = user.pokemons.find(p => p.id === pokemonId);
    if (!poke) return false;

    // 1. Busca a NOVA lista de golpes na API baseada no Nível atual.
    // ⚠️ Importante: A função 'getMovesFromAPI' deve ter a lógica para retornar APENAS os golpes
    // que o Pokémon deve ter no nível 'poke.level' (ex: os últimos 4 golpes aprendidos).
    const newMoves = await getMovesFromAPI(poke.nome, poke.level); 
    
    // Se a API não retornar um array válido de golpes, não substituímos para evitar erros.
    if (!Array.isArray(newMoves) || newMoves.length === 0) {
        return false; 
    }
    
    // 2. EXCLUSÃO E ADIÇÃO: Esta linha substitui (exclui os antigos e adiciona os novos).
    poke.golpes = newMoves; 

    // Salva o banco de dados (Assumindo que loadDB e saveDB funcionam)
    let db = loadDB();
    db[userId] = user;
    saveDB(db);

    // Retorna a nova lista de golpes para ser usada na mensagem de sucesso
    return newMoves; 
}



// ============================ SISTEMA DE BATALHA DE POKÉMON ============================

// Batalhas pendentes
const pendingBattles = {};

// Tipos básicos de Pokémon
const pokemonTypes = {
    fire: "fire",
    water: "water",
    grass: "grass",
    electric: "electric",
    rock: "rock",
    ground: "ground",
    psychic: "psychic",
    dark: "dark",
    fairy: "fairy",
    dragon: "dragon",
};

// Matriz de vantagens e fraquezas
const typeEffectiveness = {
    fire:     { weak: ["water", "rock", "ground"], strong: ["grass"] },
    water:    { weak: ["electric", "grass"], strong: ["fire", "rock"] },
    grass:    { weak: ["fire", "ice", "flying"], strong: ["water", "ground"] },
    electric: { weak: ["ground"], strong: ["water", "flying"] },
};

const typeEffectiveness2 = {
    normal:     { weak: ["fighting"], resist: [], immune: ["ghost"] },
    fire:       { weak: ["water","ground","rock"], resist: ["fire","grass","ice","bug","steel","fairy"], immune: [] },
    water:      { weak: ["electric","grass"], resist: ["fire","water","ice","steel"], immune: [] },
    electric:   { weak: ["ground"], resist: ["electric","flying","steel"], immune: [] },
    grass:      { weak: ["fire","ice","poison","flying","bug"], resist: ["water","grass","electric","ground"], immune: [] },
    ice:        { weak: ["fire","fighting","rock","steel"], resist: ["ice"], immune: [] },
    fighting:   { weak: ["flying","psychic","fairy"], resist: ["bug","rock","dark"], immune: [] },
    poison:     { weak: ["ground","psychic"], resist: ["grass","fighting","poison","bug","fairy"], immune: [] },
    ground:     { weak: ["water","grass","ice"], resist: ["poison","rock"], immune: ["electric"] },
    flying:     { weak: ["electric","ice","rock"], resist: ["grass","fighting","bug"], immune: ["ground"] },
    psychic:    { weak: ["bug","ghost","dark"], resist: ["fighting","psychic"], immune: [] },
    bug:        { weak: ["fire","flying","rock"], resist: ["grass","fighting","ground"], immune: [] },
    rock:       { weak: ["water","grass","fighting","ground","steel"], resist: ["normal","fire","poison","flying"], immune: [] },
    ghost:      { weak: ["ghost","dark"], resist: ["poison","bug"], immune: ["normal","fighting"] },
    dragon:     { weak: ["ice","dragon","fairy"], resist: ["fire","water","grass","electric"], immune: [] },
    dark:       { weak: ["fighting","bug","fairy"], resist: ["ghost","dark"], immune: ["psychic"] },
    steel:      { weak: ["fire","fighting","ground"], resist: ["normal","grass","ice","flying","psychic","bug","rock","dragon","steel","fairy"], immune: ["poison"] },
    fairy:      { weak: ["poison","steel"], resist: ["fighting","bug","dark"], immune: ["dragon"] }
};


// Função para pegar o tipo do Pokémon pela API ou outro banco local


// Cache simples para evitar requisições repetidas
const typeCache = {};

async function getPokemonType(name) {
    name = name.toLowerCase().trim();

    if (typeCache[name]) return typeCache[name];

    try {
        const res = await fetch(`https://pokeapi.co/api/v2/pokemon/${name}`);
        const json = await res.json();

        const tipo = json.types[0].type.name;

        typeCache[name] = tipo;
        return tipo;

    } catch (err) {
        console.error("Erro ao buscar tipo do Pokémon:", err);
        return "normal";
    }
}


// Calcula chance de vitória
function calcularChance(pokeA, pokeB) {

    const levelA = pokeA.level;
    const levelB = pokeB.level;

    const typeA = getPokemonType(pokeA.nome);
    const typeB = getPokemonType(pokeB.nome);

    let bonusA = 1;
    let bonusB = 1;

    // VANTAGEM DE TIPOS
    if (typeEffectiveness[typeA]?.strong.includes(typeB)) bonusA += 0.5;
    if (typeEffectiveness[typeA]?.weak.includes(typeB))   bonusA -= 0.5;

    if (typeEffectiveness[typeB]?.strong.includes(typeA)) bonusB += 0.5;
    if (typeEffectiveness[typeB]?.weak.includes(typeA))   bonusB -= 0.5;

    // Fórmula final
    const poderA = levelA * bonusA;
    const poderB = levelB * bonusB;

    const total = poderA + poderB;

    return {
        chanceA: poderA / total,
        chanceB: poderB / total
    };
}




          // ---------------- COMANDOS ----------------
          switch (true) {
            // ---------------- MENU ----------------
            case text === "/menu": {
              await sock.sendMessage(from, {
                text:
                  "📜 *MENU DO BOT*\n\n" +
                  "🪙 /saldo – ver saldo\n" +
                  "🏆 /rank – ranking global\n" +
                  "🪙 /flip cara valor – cara/coroa\n" +
                  "🎁 /daily – coletar recompensa diária\n" +
                  "🎲 /dice valor – apostar no dado\n" +
                  "🎰 /slot valor – caça-níquel\n" +
                  "👤 /perfil – ver perfil completo\n" +
                  "🧨 /steal nome  – tentar roubar alguém\n" +
                  "🎁 /Doar nome valor – doe um valor a alguém" +
                  "🎯 /roleta valor – tente a sorte\n" +
                  "🌾 /farm – para farmar um pouco de créditos\n" +
                  "🔴 /pokemenu – comandos pokemon\n" + 
                  "💌 /waifupic – imagem aleatória de uma waifu"
              });
              break;
            }
            case text.startsWith("/pokemenu"): {
              await sock.sendMessage(from, {
                text:
                  "📜 *COMANDOS POKÉMON*\n\n" +
                  "/poke – spawnar um pokémon aleatório\n" +
                  "/meuspokemons – pokemons na sua party\n" +
                  "/treinar – treinar um pokemon\n" +
                  "/soltar – Liberte um pokemon e libere espaço na party\n" +
                  "/batalhap nome – Batalhe com outro jogador" +
                  "/spawnpoke – spawne um pokemon para batalhar" +
                  "/atualizargolpes – atualize os golpes do seu pokemon ao capturar e subir de nível" +
                  "/corrigirgolpes – necessário usar depois de atualizar os golpes de todos os seus pokemon"
                   });
              break;
            }

            // ---------------- ROLETA ----------------
            case text.startsWith("/roleta"): {
              const partes = text.split(" ");

              // Validação
              if (partes.length < 2) {
                await sock.sendMessage(from, {
                  text: "❌ Uso incorreto!\nUse: */roleta 500*"
                });
                break;
              }

              const aposta = parseInt(partes[1]);
              const userId = number;
              const user = getUser(userId);

              // não permitir apostar se estiver preso
              if (user.preso && Date.now() < (user.prisao_ate || 0)) {
                await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar. use */fuga* para tentar escapar (cooldown 2 min)." });
                break;
              }

              if (isNaN(aposta) || aposta <= 0) {
                await sock.sendMessage(from, { text: "❌ Valor de aposta inválido!" });
                break;
              }

              if (user.saldo < aposta) {
                await sock.sendMessage(from, {
                  text: `❌ Você não tem saldo suficiente!\nSaldo atual: ${user.saldo}`
                });
                break;
              }

              // 50% de chance — roleta completamente aleatória
              const ganhou = Math.random() < 0.5;

              // Caminhos das imagens
              const caminhoVitoria = path.join(raiz, "media", "roleta_win.jpg");
              const caminhoDerrota = path.join(raiz, "media", "roleta_lose.jpg");

              if (ganhou) {
                user.saldo += aposta;
                updateUser(userId, user);

                // enviar imagem com checagem
                await safeSendMediaImage(sock, from, caminhoVitoria, `🎉 *VOCÊ GANHOU!*\n\n💰 Ganhou: +${aposta}\n💳 Novo saldo: *${user.saldo}*`);
              } else {
                user.saldo -= aposta;
                updateUser(userId, user);

                await safeSendMediaImage(sock, from, caminhoDerrota, `💀 *VOCÊ PERDEU!*\n\n❌ Perdeu: -${aposta}\n💳 Novo saldo: *${user.saldo}*`);

                // NOTE: Modelo B prende apenas em caso de crime (/steal), não por apostas.
                // Portanto, não prendemos aqui mesmo que saldo fique negativo.
              }

              break;
            }
             


            // ---------------- SALDO ----------------
            case text === "/saldo": {
              const userId = number;
              const user = getUser(userId);

              await sock.sendMessage(from, {
                text: `💰 *Saldo atual de ${user.nome || nome}:*\n\n⭐ ${user.saldo}`
              });

              break;
            }

            // ---------------- DAILY ----------------
            case text === "/daily": {
              const user = getUser(number);

              // não permitir daily se preso
              if (user.preso && Date.now() < (user.prisao_ate || 0)) {
                await sock.sendMessage(from, { text: "🚔 Você está preso e não pode coletar daily. use */fuga* para tentar escapar (cooldown 2 min)." });
                break;
              }

              const agora = Date.now();

              if (user.lastDaily && agora - user.lastDaily < 86400000) {
                const horasRestantes = 24 - Math.floor((agora - user.lastDaily) / 3600000);
                await sock.sendMessage(from, {
                  text: `⏳ Você já coletou o daily hoje! Volte em ${horasRestantes}h.`
                });
                break;
              }

              user.saldo += 1000;
              user.lastDaily = agora;
              updateUser(number, user);

              await sock.sendMessage(from, {
                text: `🎁 *Daily coletado!*\nVocê recebeu ⭐ 1000!\n💰 Saldo: ${user.saldo}`
              });
              break;
            }

            // ---------------- DICE ----------------
            case text.startsWith("/dice"): {
              const partes = text.split(" ");
              if (partes.length < 2) {
                await sock.sendMessage(from, { text: "❌ Use: /dice 500" });
                break;
              }

              const aposta = parseInt(partes[1]);
              const user = getUser(number);

              // não permitir apostar se preso
              if (user.preso && Date.now() < (user.prisao_ate || 0)) {
                await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar. use */fuga* para tentar escapar (cooldown 2 min)." });
                break;
              }

              if (user.saldo < aposta) {
                await sock.sendMessage(from, { text: "❌ Saldo insuficiente." });
                break;
              }

              const dado = Math.floor(Math.random() * 6) + 1;
              const ganhou = dado === 6;

              user.saldo += ganhou ? aposta : -aposta;
              updateUser(number, user);

              await sock.sendMessage(from, {
                text:
                  `🎲 *DADO*\nSaiu: ${dado}\n\n` +
                  (ganhou ? "🎉 Você ganhou!" : "😢 Você perdeu!") +
                  `\n💰 Saldo: ${user.saldo}`
              });
              break;
            }

            // ---------------- RANK ----------------
            case text === "/rank": {
              const { loadDB } = require("../database/db");

              const db = loadDB();

              // transformar em array para ordenar
              const ranking = Object.entries(db)
                .map(([id, data]) => ({
                  id,
                  nome: data.nome || "Jogador",
                  saldo: data.saldo || 0
                }))
                .sort((a, b) => b.saldo - a.saldo) // maior saldo primeiro
                .slice(0, 10); // top 10

              if (ranking.length === 0) {
                await sock.sendMessage(from, {
                  text: "📊 Nenhum jogador encontrado no ranking!"
                });
                break;
              }

              // montar mensagem
              let msgRank = "🏆 *RANKING DOS JOGADORES*\n\n";

              ranking.forEach((user, index) => {
                msgRank += `🥇 *${index + 1}º* — ${user.nome}\n💰 Saldo: ${user.saldo}\n\n`;
              });

              await sock.sendMessage(from, { text: msgRank });
              break;
            }
            //POKEMON
            
// encontros[userId] = { nome, imagem }

//GERAR ENCONTRO POKEMON
case text.startsWith("/poke"): {
    const userId = number;
    let cache = loadPokeCache();
    const agora = Date.now();
    const cd = cooldownPoke[userId] || 0;

    // ---- SISTEMA DE COOLDOWN (30s = 30000 ms) ----
    if (agora < cd) {
        const restante = ((cd - agora) / 1000).toFixed(1);
        await sock.sendMessage(from, { 
            text: `⏳ Você deve esperar *${restante}s* para usar /poke novamente!` 
        });
        break;
    }

    // define novo cooldown
    cooldownPoke[userId] = agora + 30000;
    // ------------------------------------------------

    // ID aleatório da Pokédex
    const randomId = Math.floor(Math.random() * 898) + 1;

    // Se o Pokémon já está no cache → usa local
    let pokemonData = cache[randomId];

    // Se não tem cache, tenta baixar
    if (!pokemonData) {
        try {
            const url = `https://pokeapi.co/api/v2/pokemon/${randomId}`;
            const response = await fetch(url);

            if (!response.ok) throw new Error("API bloqueou");

            const json = await response.json();

            pokemonData = {
                id: randomId,
                name: json.name,
                sprite: json.sprites.front_default
            };

            cache[randomId] = pokemonData;
            savePokeCache(cache);

        } catch (e) {
            // API caiu? tenta usar cache antigo
            if (pokemonData) {
                await sock.sendMessage(from, { text: "⚠️ API indisponível, usando Pokémon em cache..." });
            } else {
                await sock.sendMessage(from, { text: "❌ Falha ao buscar Pokémon (API fora do ar e sem cache)." });
                break;
            }
        }
    }

    const nomePoke = pokemonData.name;
    const spriteUrl = pokemonData.sprite;

    // =============================
    // BAIXAR E SALVAR IMAGEM LOCAL
    // =============================
    const localImgPath = path.join(__dirname, "..", "cache", "poke", `${randomId}.png`);

    if (!fs.existsSync(localImgPath)) {
        try {
            const imgBuffer = await fetch(spriteUrl).then(r => r.arrayBuffer());
            fs.writeFileSync(localImgPath, Buffer.from(imgBuffer));
        } catch {
            await sock.sendMessage(from, { text: "❌ Erro ao baixar a imagem do Pokémon." });
            break;
        }
    }

    // Armazena encontro atual no sistema
    encontros[userId] = {
        id: randomId,
        nome: nomePoke,
        imagem: localImgPath
    };

    // envia mensagem com imagem
    await sock.sendMessage(from, {
        image: { url: localImgPath },
        caption:
`✨ *Um Pokémon selvagem apareceu!* ✨

🐾 *${nomePoke.toUpperCase()}*
O que deseja fazer?

🔶 */capturar*
🔷 */fugir*`
    });

    break;
}

//CAPTURAR
case text.startsWith("/capturar"): {
    const userId = number;
    const user = getUser(userId);


    if (!encontros[userId]) {
        await sock.sendMessage(from, { text: "⚠️ Nenhum Pokémon para capturar!" });
        break;
    }

    if (!user.pokemons) user.pokemons = [];

    //limite de captura
if (user.pokemons.length >= 6) {
    await sock.sendMessage(from, { text: "❌ Você já possui *6 Pokémons*! Libere um com */soltar* para capturar novos." });
    break;
}
// --------------------

    const poke = encontros[userId];

    // 60% de chance de captura
    const sucesso = Math.random() < 0.6;

    if (!sucesso) {
        delete encontros[userId];
        await sock.sendMessage(from, { text: "❌ O Pokémon escapou!" });
        break;
    }

    const pokemons = user.pokemons || [];
    const nextId = pokemons.length > 0 ? pokemons[pokemons.length - 1].id + 1 : 1;

    // adiciona ao perfil do player
    user.pokemons.push({
        id:nextId,
        nome: poke.nome,
        imagem: poke.imagem,
        data: Date.now(),
        level: 1,
        xp: 0,
        treinando: false,
        fimTreino: null,
        HP: null,
    });
   

    updateUser(userId, user);
    delete encontros[userId];

    await sock.sendMessage(from, {
        text: `🎉 *Você capturou ${poke.nome.toUpperCase()}!*`
    });

    break;
}

//FUGIR(POKEMON)
case text.startsWith("/fugir"): {
    const userId = number;

    if (!encontros[userId]) {
        await sock.sendMessage(from, { text: "⚠️ Você não está enfrentando nenhum Pokémon!" });
        break;
    }

    delete encontros[userId];

    await sock.sendMessage(from, { text: "🏃💨 Você fugiu com sucesso!" });

    break;
}

// ---------------- SOLTAR POKEMON ----------------
case text.startsWith("/soltar"): {

    const userId = number;
    const user = getUser(userId);

    if (!user.pokemons || user.pokemons.length === 0) {
        await sock.sendMessage(from, { text: "❌ Você não possui nenhum Pokémon para soltar." });
        break;
    }

    const partes = text.split(" ");
    const escolha = parseInt(partes[1]);

    // Se o usuário não escolheu, listar os pokémons
    if (isNaN(escolha)) {
        let lista = "📜 *Seus Pokémons*\n\n";
        user.pokemons.forEach((p, i) => {
            lista += `*${i + 1}.* ${p.name} — Lvl ${p.level}\n`;
        });
        lista += "\nDigite */soltar número* para liberar um Pokémon.\nEx: */soltar 2*";

        await sock.sendMessage(from, { text: lista });
        break;
    }

    // Índice válido?
    if (escolha < 1 || escolha > user.pokemons.length) {
        await sock.sendMessage(from, { text: "❌ Número inválido! Veja sua lista com */soltar*" });
        break;
    }

    const pokemonSolto = user.pokemons[escolha - 1];

    // Remove da lista
    user.pokemons.splice(escolha - 1, 1);
    updateUser(userId, user);

    await sock.sendMessage(from, {
        text: `🌿 *Pokémon libertado!*\n\nVocê soltou *${pokemonSolto.name}* de volta para a natureza.`
    });

    break;
}


// MEUS POKEMONS
case text.startsWith("/meuspokemons"): {
    const userId = number;
    const user = getUser(userId);

    if (!user.pokemons.length) {
        await sock.sendMessage(from, { text: "📭 Você ainda não capturou nenhum Pokémon." });
        break;
    }

    let lista = user.pokemons
        .map(p => `ID: ${p.id} | ${p.nome} (Lvl ${p.level})`)
        .join("\n");

    await sock.sendMessage(from, {
        text: `📘 *SEUS POKÉMONS*\n\n${lista}\n\nUse: /transferirp nome da pessoa ID`
    });

    break;
}


// ---------------- TREINAR POKÉMON (COM TEMPO) ----------------
case text.startsWith("/treinar"): {
    const userId = number;
    const user = getUser(userId);

    if (!user.pokemons || user.pokemons.length === 0) {
        await sock.sendMessage(from, { text: "❌ Você não possui nenhum Pokémon!" });
        break;
    }

    const partes = text.split(" ");

    // ---------- LISTAR POKÉMONS ----------
    if (partes.length === 1) {
        let lista = "📘 *Seus Pokémons*\n\n";

        user.pokemons.forEach((pkm, i) => {
            let status = "🟢 Livre";

            if (pkm.treinando) {
                const resta = pkm.fimTreino - Date.now();

                if (resta <= 0) {
                    status = "⚪ Finalizando...";
                } else {
                    const minRest = Math.floor(resta / 60000);
                    status = `⏳ Treinando (${minRest} min restantes)`;
                }
            }

            lista += `🔹 *${i + 1}.* ${pkm.nome.toUpperCase()} — Lvl ${pkm.level} (XP: ${pkm.xp}) — ${status}\n`;
        });

        lista += "\nUse: */treinar 1*\npara treinar um Pokémon.";

        await sock.sendMessage(from, { text: lista });
        break;
    }


    // ---------- TREINAR UM POKÉMON ----------
    const index = parseInt(partes[1]) - 1;
    if (isNaN(index) || index < 0 || index >= user.pokemons.length) {
        await sock.sendMessage(from, { text: "❌ Índice inválido!" });
        break;
    }

    const pkm = user.pokemons[index];

    // Se já está treinando
    if (pkm.treinando) {
        const resta = pkm.fimTreino - Date.now();
        const minRest = Math.max(Math.floor(resta / 60000), 0);

        await sock.sendMessage(from, {
            text: `⏳ *${pkm.nome.toUpperCase()}* já está treinando!\nRestam *${minRest} minutos*.`
        });
        break;
    }

    // DURAÇÃO DO TREINO: 5–10 minutos
    const min = Math.floor(Math.random() * 6) + 5;
    const duration = min * 60000;
    const fim = Date.now() + duration;

    // Marca treino
    pkm.treinando = true;
    pkm.fimTreino = fim;

    // ID real do Pokémon
    const pokemonId = pkm.id;

    updateUser(userId, user);

    await sock.sendMessage(from, {
        text: `💪 *TREINO INICIADO!*\n\n🐾 ${pkm.nome.toUpperCase()}\n⌛ Tempo estimado: *${min} minutos*.`
    });


    // ----------- TIMER DO TREINO -----------
    setTimeout(async () => {
        const u = getUser(userId);
        const poke = u.pokemons.find(p => p.id === pokemonId);

        // Se o Pokémon desapareceu, foi removido ou reiniciado
        if (!poke || !poke.treinando) return;

        // Se já passou do tempo (proteção contra delays)
        if (Date.now() < poke.fimTreino) return;

        // XP ganho
        const ganho = Math.floor(Math.random() * 16) + 10; // 10–25
        poke.xp += ganho;

        const necessario = poke.level * 50;
        let msg = `🏋️ *TREINO CONCLUÍDO!*\n\n🐾 ${poke.nome.toUpperCase()}\nGanhou *${ganho} XP*!`;

        // Level up
        if (poke.xp >= necessario) {
            poke.xp -= necessario;
            poke.level++;
            msg += `\n🎉 *LEVEL UP!* Agora é nível ${poke.level}!`;
        }

        // Finaliza treino
        poke.treinando = false;
        poke.fimTreino = null;

        updateUser(userId, u);

        await sock.sendMessage(from, { text: msg });

    }, duration);

    break;
}

// ============================ /resettreino — Resetar Treino ============================
case text.startsWith("/resettreino"): {
    const player = number;
    const partes = text.trim().split(" ");

    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /resettreino ID_do_pokemon" });
        break;
    }

    const idEscolhido = parseInt(partes[1]);
    if (isNaN(idEscolhido)) {
        await sock.sendMessage(from, { text: "❌ O ID informado não é válido." });
        break;
    }

    const user = getUser(player);

    if (!user.pokemons || user.pokemons.length === 0) {
        await sock.sendMessage(from, { text: "❌ Você não possui Pokémons." });
        break;
    }

    const pkm = user.pokemons.find(p => p.id === idEscolhido);

    if (!pkm) {
        await sock.sendMessage(from, { text: "❌ Nenhum Pokémon encontrado com esse ID." });
        break;
    }

    // Resetar estado de treino
    pkm.treinando = false;
    pkm.fimTreino = null;

    updateUser(player, user);

    await sock.sendMessage(from, {
        text: `✅ O treinamento de *${pkm.nome.toUpperCase()}* foi resetado!\nEle agora está livre novamente.`
    });

    break;
}

// ============================ /transferirp — Transferir Pokémon ============================
case text.startsWith("/transferirp"): {

    const partes = text.trim().split(" ");

    if (partes.length < 3) {
        await sock.sendMessage(from, { 
            text: "❌ Use:\n/transferirp nome_do_usuario ID_do_pokemon" 
        });
        break;
    }

    // Quem está realizando a transferência
    const remetenteId = number;
    const remetente = getUser(remetenteId);

    // Nome do destinatário (pode ter espaços)
    const nomeDestino = partes.slice(1, partes.length - 1).join(" ");
    const destinatarioId = findUserByName(nomeDestino);

    if (!destinatarioId) {
        await sock.sendMessage(from, { text: "❌ Nenhum usuário encontrado com esse nome." });
        break;
    }

    if (destinatarioId === remetenteId) {
        await sock.sendMessage(from, { text: "❌ Você não pode transferir Pokémon para si mesmo." });
        break;
    }

    const destinatario = getUser(destinatarioId);

    // ID do pokémon
    const idPokemon = parseInt(partes[partes.length - 1]);

    if (isNaN(idPokemon)) {
        await sock.sendMessage(from, { text: "❌ ID do Pokémon inválido." });
        break;
    }

    // Procurar Pokémon no inventário do remetente
    const indexPoke = remetente.pokemons.findIndex(p => p.id === idPokemon);

    if (indexPoke === -1) {
        await sock.sendMessage(from, { text: "❌ Você não possui um Pokémon com esse ID." });
        break;
    }

    const pokemon = remetente.pokemons[indexPoke];

    // Trava para impedir de enviar pokémon treinando
    if (pokemon.treinando) {
        await sock.sendMessage(from, { 
            text: `❌ O Pokémon *${pokemon.nome.toUpperCase()}* está treinando e não pode ser transferido.` 
        });
        break;
    }

    // Remover do remetente
    remetente.pokemons.splice(indexPoke, 1);

    // Adicionar ao destinatário
    destinatario.pokemons.push(pokemon);

    // Salvar alterações
    updateUser(remetenteId, remetente);
    updateUser(destinatarioId, destinatario);

    await sock.sendMessage(from, {
        text: `✅ *Transferência concluída!*\n\n` +
              `📤 Você enviou o Pokémon *${pokemon.nome.toUpperCase()}* (ID ${pokemon.id}) para *${destinatario.nome}*!`
    });

    break;
}

// =============== /pokeinfo ===================
case text.startsWith("/pokeinfo"): {

    const partes = text.trim().split(" ");

    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /pokeinfo nome_do_pokemon" });
        break;
    }

    const nome = partes[1].toLowerCase();

    try {
        const res = await fetch(`https://pokeapi.co/api/v2/pokemon/${nome}`);
        if (!res.ok) {
            await sock.sendMessage(from, { text: "❌ Pokémon não encontrado!" });
            break;
        }

        const data = await res.json();

        const pokeName = data.name.toUpperCase();
        const types = data.types.map(t => t.type.name);

        const abilities = data.abilities.map(a => a.ability.name).join(", ");

        const altura = (data.height / 10).toFixed(1);
        const peso = (data.weight / 10).toFixed(1);

        // Stats
        const stats = data.stats
            .map(s => `${s.stat.name}: ${s.base_stat}`)
            .join("\n");

        // Imagem
        const img = data.sprites.other["official-artwork"].front_default || data.sprites.front_default;

        // ================= FRAQUEZAS E RESISTÊNCIAS ====================
        let fraquezas = new Set();
        let resistencias = new Set();
        let imunes = new Set();

        types.forEach(type => {
            const info = typeEffectiveness2[type];
            if (!info) return;

            info.weak.forEach(t => fraquezas.add(t));
            info.resist.forEach(t => resistencias.add(t));
            info.immune.forEach(t => imunes.add(t));
        });

        // Remover conflitos (ex: fraqueza + resistência)
        fraquezas.forEach(t => {
            if (resistencias.has(t)) {
                fraquezas.delete(t);
                resistencias.delete(t);
            }
        });

        // ================= CADEIA EVOLUTIVA ====================
        const speciesRes = await fetch(data.species.url);
        const speciesData = await speciesRes.json();

        const evoRes = await fetch(speciesData.evolution_chain.url);
        const evoData = await evoRes.json();

        function parseEvolution(chain, arr = []) {
            arr.push(chain.species.name);
            chain.evolves_to.forEach(next => parseEvolution(next, arr));
            return arr;
        }

        const cadeia = parseEvolution(evoData.chain);
        const cadeiaTexto = cadeia.map(p => p.toUpperCase()).join(" ➜ ");

        // ================= MOVIMENTOS APRENDIDOS ====================
        const moves = data.moves
            .map(m => {
                const nivel = m.version_group_details
                    .find(v => v.move_learn_method.name === "level-up");

                if (!nivel) return null;

                return { name: m.move.name, level: nivel.level_learned_at };
            })
            .filter(m => m && m.level > 0)
            .sort((a, b) => a.level - b.level);

        let movesTexto = moves.length
            ? moves.map(m => `Lv ${m.level} → ${m.name}`).join("\n")
            : "Nenhum movimento por nível encontrado.";

        // ================= MONTAR TEXTO ====================
        let caption =
`📘 *POKÉDEX – ${pokeName}*

🔹 *Tipos:* ${types.join(", ")}
🔹 *Altura:* ${altura} m
🔹 *Peso:* ${peso} kg
🔹 *Habilidades:* ${abilities}

📊 *Status Base:*
${stats}

🛡 *Resistências:* ${[...resistencias].join(", ") || "Nenhuma"}
🔥 *Fraquezas:* ${[...fraquezas].join(", ") || "Nenhuma"}
✨ *Imunidades:* ${[...imunes].join(", ") || "Nenhuma"}

🔁 *Cadeia Evolutiva:*
${cadeiaTexto}

📚 *Movimentos por Nível:*
${movesTexto}
`;

        // Enviar com imagem
        await sock.sendMessage(from, {
            image: { url: img },
            caption
        });

    } catch (err) {
        console.error("Erro pokeinfo:", err);
        await sock.sendMessage(from, { text: "❌ Erro ao buscar dados da Pokédex." });
    }

    break;
}




//BATALHA POKEMON
case text.startsWith("/pvp"): {
    const partes = text.trim().split(" ");

    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /pvp nome_do_adversário" });
        break;
    }

    const nomeAlvo = partes.slice(1).join(" ");
    // O ID/Número do Desafiado
    const desafiado = findUserByName(nomeAlvo); // Supondo que findUserByName retorna o ID do usuário

    if (!desafiado) {
        await sock.sendMessage(from, { text: "❌ Nenhum usuário encontrado com esse nome." });
        break;
    }

    // O ID/Número do Desafiante (quem enviou a mensagem)
    const desafiante = number; 

    if (desafiante === desafiado) {
        await sock.sendMessage(from, { text: "❌ Você não pode batalhar contra si mesmo." });
        break;
    }

    const userA = getUser(desafiante);

    if (!userA.pokemons.length) {
        await sock.sendMessage(from, { text: "❌ Você não tem nenhum Pokémon!" });
        break;
    }
    
    // Validar se o Pokémon não está "morto" (dead: true) se essa lógica for usada
    if (!userA.pokemons.some(p => !p.dead)) {
         await sock.sendMessage(from, { text: "❌ Todos os seus Pokémons estão desmaiados!" });
         break;
    }

    // Inicializa a Batalha
    const battleObj = {
        desafiante: desafiante, // ✅ Agora definida
        desafiado: desafiado,   // ✅ Agora definida
        step: "pickA", 
        pokeA: null,
        pokeB: null,
        currentTurn: null,
        battleLog: []
    };

    battles[desafiante] = battleObj;
    battles[desafiado] = battleObj;

    let lista = userA.pokemons
        .filter(p => !p.dead) // Apenas Pokémons que não estão "mortos"
        .map(p => `${p.id} → ${p.nome} (Lvl ${p.level})`)
        .join("\n");

    await sock.sendMessage(from, {
        text: `🔥 *BATALHA PVP INICIADA!*\n\n👤 *Desafiante:* ${userA.nome}\n\n📌 *Seus Pokémons:*\n${lista}\n\nEscolha seu Pokémon usando:\n/selecionar ID`
    });

    break;
}
case text.startsWith("/selecionar"): {
    const battle = battles[number];
    if (!battle) {
        // ... (Mensagem de erro) ...
        break;
    }

    // Declaração correta de 'user' para o remetente
    const user = getUser(number); 
    
    const partes = text.trim().split(" ");
    if (partes.length < 2) {
        // ... (Mensagem de erro) ...
        break;
    }

    const idEscolhido = partes[1];
    const poke = user.pokemons.find(p => p.id == idEscolhido);

    if (!poke) {
        // ... (Mensagem de erro) ...
        break;
    }
    
    // Assumindo que poke.hp é o HP MÁXIMO (total).
    // Cria uma cópia do Pokémon para a batalha com HP atual
    const pokeComHP = { ...poke, currentHP: poke.hp }; 

    // ================= DESAFIANTE ESCOLHE =================
    if (battle.step === "pickA" && number === battle.desafiante) {
        battle.pokeA = pokeComHP;
        battle.step = "pickB";

        // ✅ Declaração de userB (Desafiado)
        const userB = getUser(battle.desafiado); 

        let lista = userB.pokemons
            .filter(p => !p.dead) 
            .map(p => `${p.id} → ${p.nome} (Lvl ${p.level})`)
            .join("\n");

        await sock.sendMessage(from, {
            text: `⚔️ Agora é a vez de *${userB.nome}* escolher!\n\n📌 *Seus Pokémons:*\n${lista}\n\nUse: /selecionar ID`
        });

        break;
    }

    // ================= DESAFIADO ESCOLHE =================
    if (battle.step === "pickB" && number === battle.desafiado) {
        battle.pokeB = pokeComHP;
        
        battle.currentTurn = battle.desafiante;
        battle.step = "battle";

        // ✅ Declaração de userA (Desafiante)
        const userA = getUser(battle.desafiante); 
        
        const golpesA = battle.pokeA.golpes
            .map((g, index) => `${index + 1} → ${g.nome} (Pow: ${g.power})`)
            .join("\n");
        
        await sock.sendMessage(from, {
            text: `⚔️ *A BATALHA COMEÇA!* ⚔️\n\n${battle.pokeA.nome} vs ${battle.pokeB.nome}\n\n👉 É a vez de **${userA.nome}** (com ${battle.pokeA.nome})!\n\n📌 *Golpes de ${battle.pokeA.nome}:*\n${golpesA}\n\nUse: /atacar NÚMERO_DO_GOLPE`
        });

        break;
    }
    
    break;
}


// =========================================================
// 2. CORREÇÃO DENTRO DO CASE /atacar
// =========================================================
case text.startsWith("/atacar"): {
    const battle = battles[number];
    if (!battle || battle.step !== "battle" || number !== battle.currentTurn) {
        await sock.sendMessage(from, { text: "❌ Não é sua vez de atacar ou você não está em uma batalha ativa." });
        break;
    }
    
    const partes = text.trim().split(" ");
    const numGolpe = parseInt(partes[1]);
    
    if (isNaN(numGolpe)) {
        await sock.sendMessage(from, { text: "❌ Use: /atacar NÚMERO_DO_GOLPE" });
        break;
    }
    
    // Determina quem é o atacante e quem é o defensor
    const isPlayerA = number === battle.desafiante;
    const atacanteObj = isPlayerA ? battle.pokeA : battle.pokeB; // Cópia temporária
    const defensorObj = isPlayerA ? battle.pokeB : battle.pokeA;

    const userAtacante = getUser(number);
    const userDefensor = getUser(isPlayerA ? battle.desafiado : battle.desafiante);

    const golpe = atacanteObj.golpes[numGolpe - 1];

    if (!golpe) {
        await sock.sendMessage(from, { text: "❌ Número de golpe inválido." });
        break;
    }

    // ✅ CORREÇÃO: Declaração e atribuição de danoAplicado
    const danoAplicado = calcularDano(atacanteObj, golpe); 
    
    // Reduz o HP do defensor
    defensorObj.currentHP = Math.max(0, defensorObj.currentHP - danoAplicado);
    
    battle.battleLog.push(`💥 *${atacanteObj.nome}* usou *${golpe.nome}* em *${defensorObj.nome}*, causando ${danoAplicado} de dano!`);

    // --- FIM DE BATALHA ---
    if (defensorObj.currentHP <= 0) {
        
        // Encontrando o objeto original do Pokémon para atualização
        const pokeOriginal = userAtacante.pokemons.find(p => p.id === atacanteObj.id);
        
        // RECOMPENSAS
        const rewardMoney = Math.floor(Math.random() * 500) + 200;
        const rewardXP = Math.floor(Math.random() * 30) + 20;

        userAtacante.saldo += rewardMoney;
        userAtacante.vitorias = (userAtacante.vitorias || 0) + 1;
        userDefensor.derrotas = (userDefensor.derrotas || 0) + 1;
        
        // Atualiza XP no objeto original
        if (pokeOriginal) {
           pokeOriginal.xp += rewardXP;
           defensorObj.dead = true;
           const pokeDefensorOriginal = userDefensor.pokemons.find(p => p.id === defensorObj.id);
           if (pokeDefensorOriginal) {
              pokeDefensorOriginal.dead = true;
           }
           // Salvar usuários (você deve ter suas funções de salvamento)
           // saveUser(battle.desafiante, userAtacante);
           // saveUser(battle.desafiado, userDefensor);
        } else {
            console.error("Erro: Pokémon vencedor original não encontrado para dar XP.");
        }


        // Limpa a batalha
        delete battles[battle.desafiante];
        delete battles[battle.desafiado];

        // ... (Mensagem de vitória) ...

        await sock.sendMessage(from, {
            text: `💀 *${defensorObj.nome}* desmaiou!\n\n` + 
                  `🏆 *BATALHA ENCERRADA!*\n` + 
                  `👑 *Treinador vencedor:* ${userAtacante.nome}\n` + 
                  `🔥 *Pokémon vencedor:* ${atacanteObj.nome}\n\n` +
                  `💰 *+${rewardMoney} saldo* e 📈 *+${rewardXP} XP*`
        });
        
        break;
    }

    // --- TRANSIÇÃO DE TURNO ---
    
    // Troca o turno
    battle.currentTurn = isPlayerA ? battle.desafiado : battle.desafiante;
    
    // Define variáveis para o próximo turno
    const proximoUser = isPlayerA ? userDefensor : userAtacante;
    const proximoPoke = isPlayerA ? defensorObj : atacanteObj;
    
    const golpesProx = proximoPoke.golpes
        .map((g, index) => `${index + 1} → ${g.nome} (Pow: ${g.power})`)
        .join("\n");
        
    await sock.sendMessage(from, {
        text: `⚔️ *Log:* ${battle.battleLog.pop()}\n` +
              `💚 *HP de ${defensorObj.nome}:* ${defensorObj.currentHP} / ${defensorObj.hp}\n\n` +
              `👉 É a vez de **${proximoUser.nome}** (com ${proximoPoke.nome})!\n\n` +
              `📌 *Golpes de ${proximoPoke.nome}:*\n${golpesProx}\n\nUse: /atacar NÚMERO_DO_GOLPE`
    });

    break;
}



case text.startsWith("/waifupic"): {
  try {
    // busca imagem aleatória de waifu (sfw)
    const resp = await fetch("https://api.waifu.pics/sfw/waifu");
    const data = await resp.json();
    const url = data.url;

    if (!url) {
      await sock.sendMessage(from, { text: "❌ Não consegui buscar uma waifu no momento. Tente de novo mais tarde." });
      break;
    }

    await sock.sendMessage(from, { image: { url }, caption: "✨ Sua waifu do momento!" });
  } catch (err) {
    console.error("Erro no /waifu:", err);
    await sock.sendMessage(from, { text: "❌ Erro ao buscar waifu." });
  }
  break;
}

case text.startsWith("/waifunsfw"): {
    try {
        const categorias = ["waifu", "neko", "trap", "blowjob"];
        const categoria = categorias[Math.floor(Math.random() * categorias.length)];

        const apiUrl = `https://api.waifu.pics/nsfw/${categoria}`;

        const response = await fetch(apiUrl);
        const data = await response.json();

        if (!data.url) {
            await sock.sendMessage(from, { text: "❌ Não consegui obter uma waifu NSFW agora. Tente novamente." });
            break;
        }

        // Baixar a imagem
        const imgBuffer = await fetch(data.url).then(res => res.arrayBuffer());

        await sock.sendMessage(from, {
            image: Buffer.from(imgBuffer),
            caption: `🍓 *Waifu NSFW (${categoria})*`
        });

    } catch (e) {
        console.error(e);
        await sock.sendMessage(from, { text: "❌ Erro ao carregar waifu NSFW." });
    }

    break;
}


case text.startsWith("/atualizargolpes"): {

    const partes = text.trim().split(" ");

    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /atualizargolpes ID_do_pokemon" });
        break;
    }

    const pokeId = Number(partes[1]);
    const userId = number;
    const user = getUser(userId);

    if (!user) {
        await sock.sendMessage(from, { text: "❌ Usuário não encontrado." });
        break;
    }

    const poke = user.pokemons.find(p => p.id === pokeId);

    if (!poke) {
        await sock.sendMessage(from, { text: "❌ Você não possui um Pokémon com esse ID." });
        break;
    }

    await sock.sendMessage(from, { text: `⏳ Atualizando golpes de *${poke.nome}* (Nível ${poke.level})...` });

    // 🚨 ALTERAÇÃO: Armazena o resultado da função
    const newMoves = await updatePokemonMoves(userId, pokeId);

    if (!newMoves) {
        // Se a função retornar false
        await sock.sendMessage(from, { 
            text: "❌ Não foi possível atualizar os golpes. Isso pode ocorrer se o Pokémon não aprender golpes neste nível ou se a API falhar." 
        });
        break;
    }
    
    // Formata a lista dos golpes que foram adicionados/substituídos
    const listMoves = newMoves
        .map((g, index) => `${index + 1}. ${g.nome} (Pow: ${g.power})`)
        .join("\n");

    await sock.sendMessage(from, {
        text: `✅ Golpes de *${poke.nome}* atualizados com sucesso! (Total: ${newMoves.length} golpes)\n\n` +
              `*Golpes Atuais:*\n${listMoves}`
    });

    break;
}


case text.startsWith("/listargolpes"): {

    const partes = text.trim().split(" ");

    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /listargolpes ID_do_pokemon" });
        break;
    }

    const pokeId = Number(partes[1]);
    const user = getUser(number);

    if (!user) {
        await sock.sendMessage(from, { text: "❌ Usuário não encontrado." });
        break;
    }

    const pokemon = user.pokemons.find(p => p.id === pokeId);

    if (!pokemon) {
        await sock.sendMessage(from, { text: "❌ Você não possui um Pokémon com esse ID." });
        break;
    }

    if (!pokemon.golpes || pokemon.golpes.length === 0) {
        await sock.sendMessage(from, { 
            text: `❌ Este Pokémon não tem golpes cadastrados.\n\nUse /atualizargolpes ${pokeId}` 
        });
        break;
    }

    const listaGolpes = pokemon.golpes
        .map(g => `⚡ *${g.nome}* — nível ${g.nivel}`)
        .join("\n");

    await sock.sendMessage(from, {
        text: `📘 *Golpes de ${pokemon.nome}:*\n\n${listaGolpes}`
    });

    break;
}

// ======================================================
// /spawnpoke — Criar Pokémon Selvagem e Iniciar Batalha
// ======================================================
case text.startsWith("/spawnpoke"): {

    const userId = number;
    const user = getUser(userId);

    if (!user.pokemons || !user.pokemons.length) {
        await sock.sendMessage(from, { text: "❌ Você não tem nenhum Pokémon!" });
        break;
    }

    // Gerar Pokémon Selvagem
    const randomId = Math.floor(Math.random() * 898) + 1;
    const apiUrl = `https://pokeapi.co/api/v2/pokemon/${randomId}`;

    let pokeData;
    try {
        const resp = await fetch(apiUrl);
        pokeData = await resp.json();
    } catch (err) {
        await sock.sendMessage(from, { text: "❌ Erro ao gerar Pokémon selvagem." });
        break;
    }

    const wild = {
        nome: pokeData.name,
        hp: 50 + (Math.floor(Math.random() * 10) + 1) * 10,
        imagem: pokeData.sprites.front_default,
        moves: pokeData.moves
            .slice(0, 4)
            .map(m => ({ name: m.move.name, power: 40 }))
    };

    wildBattles[userId] = {
        userId,
        wild,
        step: "pick",
        playerPoke: null
    };

    // Lista de pokémons
    let lista = user.pokemons
        .map(p => `${p.id} → ${p.nome} (Lvl ${p.level})`)
        .join("\n");

    await sock.sendMessage(from, {
        text: `🌿 *Um Pokémon Selvagem Apareceu!*  
🐾 *${wild.nome.toUpperCase()}*  
❤️ HP: ${wild.hp}  

Escolha um Pokémon para batalhar:

${lista}

Use: */spawnsell ID*`
    });

    break;
}

// ======================================================
// /spawnsell — Escolher Pokémon do jogador
// ======================================================
case text.startsWith("/spawnsell"): {

    const userId = number;
    const battle = wildBattles[userId];

    if (!battle) {
        await sock.sendMessage(from, { text: "❌ Você não está em uma batalha /spawnpoke!" });
        break;
    }

    const partes = text.split(" ");
    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /spawnsell ID" });
        break;
    }

    const id = parseInt(partes[1]);
    const user = getUser(userId);
    const poke = user.pokemons.find(p => p.id === id);

    if (!poke) {
        await sock.sendMessage(from, { text: "❌ Pokémon não encontrado." });
        break;
    }

    // Verificar golpes
    if (!poke.golpes || !poke.golpes.length) {
        await sock.sendMessage(from, { text: "❌ Seu Pokémon não tem golpes salvos no banco de dados." });
        break;
    }

    battle.playerPoke = {
        ...poke,
        hp: 50 + poke.level * 10
    };

    battle.step = "turn";

    let texto = `
⚔ *BATALHA INICIADA!*

🐾 ${battle.playerPoke.nome.toUpperCase()}
❤️ HP: ${battle.playerPoke.hp}

VS

🌿 ${battle.wild.nome.toUpperCase()}
❤️ HP: ${battle.wild.hp}

Escolha seu golpe:

`;

    battle.playerPoke.golpes.forEach((g, i) => {
        texto += `${i + 1}. ${g.nome} (Power: ${g.power})\n`;
    });

    texto += `\nUse: */spatk N*`;

    await sock.sendMessage(from, { text: texto });

    break;
}

// ======================================================
// /spatk — Jogador Ataca
// ======================================================
case text.startsWith("/spatk"): {

    const userId = number;
    const battle = wildBattles[userId];

    if (!battle || battle.step !== "turn") {
        await sock.sendMessage(from, { text: "❌ Você não está em uma batalha ativa." });
        break;
    }

    const partes = text.split(" ");
    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /spatk N" });
        break;
    }

    const n = parseInt(partes[1]) - 1;
    const moves = battle.playerPoke.golpes;

    if (!moves[n]) {
        await sock.sendMessage(from, { text: "❌ Golpe inválido." });
        break;
    }

    const golpe = moves[n];
    const dano = golpe.power;

    battle.wild.hp -= dano;

    if (battle.wild.hp < 0) battle.wild.hp = 0;

    await sock.sendMessage(from, {
        text: `💥 *${battle.playerPoke.nome} usou ${golpe.nome}!*  
 causou *${dano} de dano!*  

🌿 ${battle.wild.nome.toUpperCase()}  
❤️ HP: ${battle.wild.hp}`
    });

    // Vitória do jogador
    if (battle.wild.hp <= 0) {
        const user = getUser(userId);

        const recompensa = 200 + Math.floor(Math.random() * 200);

        user.saldo += recompensa;
        // Localiza o Pokémon real no banco
const idx = user.pokemons.findIndex(p => p.id === battle.playerPoke.id);

if (idx !== -1) {
    user.pokemons[idx].xp += 50;
}

updateUser(userId, user);

        await sock.sendMessage(from, {
            text: `🎉 *VOCÊ VENCEU!*  
💰 Ganhou *${recompensa}* créditos  
⭐ Seu Pokémon ganhou *50 XP*`
        });

        delete wildBattles[userId];
        break;
    }

    // Agora Pokémon Selvagem Ataca
    const wildMove = battle.wild.moves[Math.floor(Math.random() * battle.wild.moves.length)];
    const dmgWild = wildMove.power;

    battle.playerPoke.hp -= dmgWild;
    if (battle.playerPoke.hp < 0) battle.playerPoke.hp = 0;

    await sock.sendMessage(from, {
        text: `⚠️ O Pokémon Selvagem atacou!  
🌿 *${battle.wild.nome} usou ${wildMove.name}!*  
Causou *${dmgWild} de dano!*  

🐾 ${battle.playerPoke.nome}  
❤️ HP: ${battle.playerPoke.hp}`
    });

    // Derrota
    if (battle.playerPoke.hp <= 0) {

        // Marca Pokémon como morto (requer Pokecenter)
        const user = getUser(userId);

        const idx = user.pokemons.findIndex(p => p.id === battle.playerPoke.id);
        if (idx !== -1) {
            user.pokemons[idx].hp = 0;
            user.pokemons[idx].dead = true;
            updateUser(userId, user);
        }

        await sock.sendMessage(from, {
            text: `💀 *VOCÊ PERDEU!*  
Seu Pokémon foi derrotado e precisa de cura.  
Use: */pcenter* para curá-lo.`
        });

        delete wildBattles[userId];
        break;
    }

    // Próximo turno do usuário
    let txt = `🎯 Escolha seu próximo golpe:\n\n`;
    moves.forEach((g, i) => {
        txt += `${i + 1}. ${g.nome} (Power: ${g.power})\n`;
    });
    txt += `\nUse * /spatk N *`;

    await sock.sendMessage(from, { text: txt });

    break;
}

case text === "/pcenter": {
    const userId = number;
    const user = getUser(userId);

    const mortos = user.pokemons.filter(p => p.dead);

    if (!mortos.length) {
        await sock.sendMessage(from, { text: "✨ Nenhum dos seus Pokémon está derrotado!" });
        break;
    }

    let lista = mortos.map(p => `ID ${p.id} → ${p.nome} (Lvl ${p.level})`).join("\n");

    await sock.sendMessage(from, {
        text:
`🏥 *PokeCenter — Cura Premium*
Os Pokémon abaixo estão derrotados:

${lista}

💰 *Custo de cura:* 300 créditos  
Use: */curarpoke ID*`
    });

    break;
}





case text.startsWith("/curarpoke"): {

    const userId = number;
    const user = getUser(userId);

    const partes = text.split(" ");
    if (partes.length < 2) {
        await sock.sendMessage(from, { text: "❌ Use: /curarpoke ID" });
        break;
    }

    const id = parseInt(partes[1]);

    const poke = user.pokemons.find(p => p.id === id);

    if (!poke) {
        await sock.sendMessage(from, { text: "❌ Pokémon não encontrado." });
        break;
    }

    if (!poke.dead) {
        await sock.sendMessage(from, { text: "❌ Este Pokémon não está derrotado!" });
        break;
    }

    if (user.saldo < 300) {
        await sock.sendMessage(from, { text: "❌ Você não tem créditos suficientes! (300 necessários)" });
        break;
    }

    // cobra
    user.saldo -= 300;

    // cura
    poke.hp = 100;
    poke.dead = false;

    updateUser(userId, user);

    await sock.sendMessage(from, {
        text:
`🏥 *Pokémon Curado!*

✨ ${poke.nome} foi totalmente restaurado!
❤️ HP: 100  
💰 300 créditos gastos`
    });

    break;
}


// ================== COMANDO /corrigirgolpes ==================

case text === "/corrigirgolpes": {
    await sock.sendMessage(from, { text: "⏳ Atualizando golpes de todos os Pokémons..." });

    const allUsers = getUsers();
    let totalGolpesAtualizados = 0;

    try {
        for (const userId in allUsers) {
            let user = allUsers[userId];
            if (!user.pokemons || !user.pokemons.length) continue;

            for (let poke of user.pokemons) {

                if (!poke.golpes || !Array.isArray(poke.golpes)) continue;

                for (let i = 0; i < poke.golpes.length; i++) {
                    const golpe = poke.golpes[i];

                    const url = `https://pokeapi.co/api/v2/move/${golpe.nome}`;
                    const res = await fetch(url);
                    if (!res.ok) continue;

                    const moveData = await res.json();

                    poke.golpes[i] = {
                        nome: golpe.nome,
                        nivel: golpe.nivel,
                        power: moveData.power || 0,
                        accuracy: moveData.accuracy || 100,
                        pp: moveData.pp || 10,
                        type: moveData.type?.name || "normal"
                    };

                    totalGolpesAtualizados++;
                }
            }

            // salva por usuário (evita corromper o arquivo todo)
            updateUser(userId, user);
        }

        await sock.sendMessage(from, { 
            text: `✅ *Golpes atualizados com sucesso!*\n\nForam atualizados *${totalGolpesAtualizados} golpes* no total.` 
        });

    } catch (e) {
        console.error("Erro ao atualizar golpes:", e);
        await sock.sendMessage(from, { text: "❌ Erro ao atualizar golpes." });
    }

    break;
}


case text.startsWith("/broadcast"): {
    try {
        const dono = "558598630666"; // coloque seu número sem @

        if (number !== dono) {
            await sock.sendMessage(from, { text: "❌ Você não tem permissão para usar este comando." });
            break;
        }

        const anuncio = text.replace("/broadcast", "").trim();
        if (!anuncio) {
            await sock.sendMessage(from, { text: "❌ Escreva a mensagem a ser enviada.\nEx: /broadcast Bom dia!" });
            break;
        }

        const chats = await sock.groupFetchAllParticipating();
        const grupos = Object.keys(chats); // IDs dos grupos

        if (grupos.length === 0) {
            await sock.sendMessage(from, { text: "⚠ O bot não está em nenhum grupo." });
            break;
        }

        await sock.sendMessage(from, { text: `📢 Enviando mensagem para ${grupos.length} grupos...` });

        for (const gid of grupos) {
            await sock.sendMessage(gid, { text: `📣 *AVISO DO BOT*\n\n${anuncio}` });
            await new Promise(res => setTimeout(res, 500)); // evitar flood
        }

        await sock.sendMessage(from, { text: "✅ Mensagem enviada para todos os grupos!" });

    } catch (e) {
        console.error("Erro no broadcast:", e);
        await sock.sendMessage(from, { text: "❌ Erro ao enviar broadcast." });
    }
    break;
}


// ---------------------- /STEAL (ROUBAR) -------------------------
case text.startsWith("/steal"): {
  try {
    const { getUser, updateUser, getUserSafe, getUsers } = require("../database/db");

    const partes = text.split(" ");

    if (partes.length < 2) {
      await sock.sendMessage(from, { text: "❌ Uso correto:\n/steal NomeDoUsuario" });
      break;
    }

    // ----- Nome do alvo -----
    const nomeAlvo = partes.slice(1).join(" ").trim().toLowerCase();

    // ----- Carrega todos usuários -----
    const todos = getUsers();

    // ----- Encontra usuário pelo nome -----
    const alvoEntry = Object.entries(todos).find(([id, u]) =>
      u.nome && u.nome.toLowerCase() === nomeAlvo
    );

    if (!alvoEntry) {
      await sock.sendMessage(from, {
        text: `❌ Nenhum usuário chamado *${nomeAlvo}* foi encontrado.`
      });
      break;
    }

    const [alvoId, alvo] = alvoEntry;

    // ID de quem executou o comando
    const ladraoId = number;
    const ladrao = getUser(ladraoId);

    // ----- Não pode roubar a si mesmo -----
    if (alvoId === ladraoId) {
      await sock.sendMessage(from, { text: "❌ Você não pode roubar a si mesmo." });
      break;
    }

    // ----- Garantir números -----
    ladrao.saldo = Number(ladrao.saldo) || 0;
    alvo.saldo = Number(alvo.saldo) || 0;

    // ----- Verificar prisão -----
    if (ladrao.preso && Date.now() < ladrao.prisao_ate) {
      await sock.sendMessage(from, {
        text: "🚔 Você está preso. Use /fuga quando o tempo permitir."
      });
      break;
    }

    // ----- Valores do roubo -----
    const MIN = 100;
    const MAX = 700;
    const valorRoubo = Math.floor(Math.random() * (MAX - MIN + 1)) + MIN;

    // ----- 50% de chance de sucesso -----
    const sucesso = Math.random() < 0.5;

    // ======================= FALHA =======================
    if (!sucesso) {
      const multa = Math.floor(Math.random() * (MAX - MIN + 1)) + MIN;

      ladrao.saldo -= multa;
      updateUser(ladraoId, { saldo: ladrao.saldo });

      await sock.sendMessage(from, {
        text: `❌ O roubo falhou!\n💸 Multa aplicada: *${multa}*\n💰 Seu novo saldo: *${ladrao.saldo}*`
      });

      // ----- Prisão se saldo ficar negativo -----
      if (ladrao.saldo < 0) {
        const minutos = 5;
        const fim = Date.now() + minutos * 60000;

        updateUser(ladraoId, {
          preso: true,
          prisao_ate: fim,
          nextFuga: fim
        });

        await sock.sendMessage(from, {
          text: `🚨 Você ficou negativo e foi preso!\n⛓️ Liberação em ${minutos} minutos.`
        });
      }

      break;
    }

    // ======================= SUCESSO =======================
    const quantiaRoubada = Math.min(alvo.saldo, valorRoubo);

    if (quantiaRoubada <= 0) {
      await sock.sendMessage(from, {
        text: "💸 A vítima não tem saldo disponível para ser roubada."
      });
      break;
    }

    // ----- Transferência -----
    alvo.saldo -= quantiaRoubada;
    ladrao.saldo += quantiaRoubada;

    updateUser(alvoId, { saldo: alvo.saldo });
    updateUser(ladraoId, { saldo: ladrao.saldo });

    await sock.sendMessage(from, {
      text: `🧨 *ROUBO BEM-SUCEDIDO!*\nVocê roubou *${quantiaRoubada}* de *${alvo.nome}*!\n💰 Seu novo saldo: *${ladrao.saldo}*`
    });

  } catch (e) {
    console.error("Erro no /steal:", e);
    await sock.sendMessage(from, {
      text: "❌ Erro ao processar o comando /steal."
    });
  }
  break;
}


// ---------------------- /DOAR -------------------------
case text.startsWith("/doar"): {
  try {
    const { getUser, updateUser, getUsers } = require("../database/db");

    const partes = text.trim().split(" ");

    // /doar NOME valor
    if (partes.length < 3) {
      await sock.sendMessage(from, { text: "❌ Uso correto: /doar NomeDoJogador valor" });
      break;
    }

    const doadorId = number;
    const nomeAlvo = partes[1].toLowerCase();
    const valor = Number(partes[2]);

    if (isNaN(valor) || valor <= 0) {
      await sock.sendMessage(from, { text: "❌ Valor inválido. Ex: /doar João 300" });
      break;
    }

    // Carregar todos os usuários do banco
    const allUsers = getUsers();

    // Procurar usuário por nome aproximado
    const alvoEntry = Object.entries(allUsers).find(([id, data]) =>
      data.nome.toLowerCase().includes(nomeAlvo)
    );

    if (!alvoEntry) {
      await sock.sendMessage(from, { text: "❌ Nenhum usuário encontrado com esse nome." });
      break;
    }

    const alvoId = alvoEntry[0];
    const alvoUser = alvoEntry[1];

    if (alvoId === doadorId) {
      await sock.sendMessage(from, { text: "❌ Você não pode doar para si mesmo." });
      break;
    }

    // Carregar usuário doador
    const doador = getUser(doadorId);
    doador.saldo = Number(doador.saldo) || 0;

    if (doador.saldo < valor) {
      await sock.sendMessage(from, { text: `❌ Você não tem saldo suficiente para doar.\n💰 Seu saldo: ${doador.saldo}` });
      break;
    }

    // Aplicar transferência
    doador.saldo -= valor;
    alvoUser.saldo = Number(alvoUser.saldo) || 0;
    alvoUser.saldo += valor;

    updateUser(doadorId, { saldo: doador.saldo });
    updateUser(alvoId, { saldo: alvoUser.saldo });

    await sock.sendMessage(from, {
      text: `🎁 *DOAÇÃO REALIZADA*\n\n💸 Você doou *${valor}* para *${alvoUser.nome}*!\n📉 Seu novo saldo: *${doador.saldo}*\n📈 Saldo do destinatário: *${alvoUser.saldo}*`
    });

  } catch (e) {
    console.error("Erro no /doar:", e);
    await sock.sendMessage(from, { text: "❌ Erro ao processar o comando /doar." });
  }

  break;
}



// STICKER ----------------------------------------------
case text === "/sticker": {
    const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;

    if (!quoted) {
        await sock.sendMessage(from, { text: "❗ Use /sticker *respondendo uma imagem*." });
        break;
    }

    if (!quoted.imageMessage) {
        await sock.sendMessage(from, { text: "❗ Você precisa responder uma *imagem*." });
        break;
    }

    try {
        const buffer = await downloadMediaMessage(
            { message: quoted },
            "buffer",
            {},
            { reuploadRequest: sock }
        );

        await sock.sendMessage(from, {
            sticker: buffer,
        });

    } catch (err) {
        console.log("Erro ao gerar sticker:", err);
        await sock.sendMessage(from, { text: "❌ Erro ao gerar sticker." });
    }

    break;
}


            // ---------------- FLIP ----------------
            case text.startsWith("/flip"): {
              // dividir a mensagem em partes
              const partes = text.split(" ");

              // validação básica
              if (partes.length < 3) {
                await sock.sendMessage(from, {
                  text: `❌ Uso incorreto!\nUse: */flip cara 500*`
                });
                break;
              }

              const escolha = partes[1]; // cara ou coroa
              const aposta = parseInt(partes[2]); // valor apostado

              if (!["cara", "coroa"].includes(escolha)) {
                await sock.sendMessage(from, {
                  text: `❌ Escolha inválida! Use: cara ou coroa.`
                });
                break;
              }

              if (isNaN(aposta) || aposta <= 0) {
                await sock.sendMessage(from, {
                  text: `❌ Valor de aposta inválido.`
                });
                break;
              }

              // carregar dados do usuário
              const userId = number; // o número já extraído anteriormente
              const user = getUser(userId);

              // não permitir apostar se preso
              if (user.preso && Date.now() < (user.prisao_ate || 0)) {
                await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar. use */fuga* para tentar escapar (cooldown 2 min)." });
                break;
              }

              if (user.saldo < aposta) {
                await sock.sendMessage(from, {
                  text: `❌ Você não possui saldo suficiente!\nSaldo atual: *${user.saldo}*`
                });
                break;
              }

              // Sorteio
              const resultado = Math.random() < 0.5 ? "cara" : "coroa";

              let ganhou = false;

              if (resultado === escolha) {
                user.saldo += aposta;
                ganhou = true;
              } else {
                user.saldo -= aposta;
              }

              updateUser(userId, user);

              await sock.sendMessage(from, {
                text: `🪙 *FLIP RESULTADO*\n\n🎯 Você escolheu: *${escolha}*\n🌀 Caiu: *${resultado}*\n\n${
                  ganhou ? "🎉 Você ganhou!" : "😢 Você perdeu!"
                }\n💰 Saldo atual: *${user.saldo}*`
              });

              break;
            }
            


            // ---------------- SLOT ----------------
            case text.startsWith("/slot"): {
              const partes = text.split(" ");
              if (partes.length < 2) {
                await sock.sendMessage(from, { text: "❌ Use: /slot 500" });
                break;
              }

              const aposta = parseInt(partes[1]);
              const user = getUser(number);

              // não permitir apostar se preso
              if (user.preso && Date.now() < (user.prisao_ate || 0)) {
                await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar. use */fuga* para tentar escapar (cooldown 2 min)." });
                break;
              }

              if (isNaN(aposta) || aposta <= 0) {
                await sock.sendMessage(from, { text: "❌ Valor inválido." });
                break;
              }

              if (user.saldo < aposta) {
                await sock.sendMessage(from, { text: "❌ Saldo insuficiente." });
                break;
              }

              const itens = ["🍒", "🍋", "⭐", "💎", "7️⃣"];
              const r1 = itens[Math.floor(Math.random() * itens.length)];
              const r2 = itens[Math.floor(Math.random() * itens.length)];
              const r3 = itens[Math.floor(Math.random() * itens.length)];

              const venceu = r1 === r2 && r2 === r3;
              user.saldo += venceu ? aposta * 3 : -aposta;
              updateUser(number, user);

              await sock.sendMessage(from, {
                text:
                  `🎰 *SLOT MACHINE*\n[ ${r1} | ${r2} | ${r3} ]\n\n` +
                  (venceu ? "🎉 JACKPOT!" : "😢 Você perdeu.") +
                  `\n💰 Saldo: ${user.saldo}`
              });
              break;
            }

            // ---------------- PERFIL ----------------
            case text === "/perfil": {
              const user = getUser(number);

              if (!user.registro) user.registro = new Date().toLocaleDateString("pt-BR");
              if (typeof user.preso === "undefined") user.preso = false;
              if (typeof user.prisao_ate === "undefined") user.prisao_ate = 0;

              let statusPrisao = user.preso && Date.now() < (user.prisao_ate || 0)
                ? `Preso até ${new Date(user.prisao_ate).toLocaleString()}`
                : "Livre";

              await sock.sendMessage(from, {
                text:
                  `👤 *SEU PERFIL*\n\n` +
                  `📛 Nome: *${user.nome}*\n` +
                  `💰 Saldo: *${user.saldo}*\n` +
                  `📆 Registrado em: *${user.registro}*\n` +
                  `🔒 Status: *${statusPrisao}*\n`
              });

              break;
            }

            // ---------------- FUGA ----------------
            case text === "/fuga": {
              const user = getUser(number);

              if (!user.preso || Date.now() >= (user.prisao_ate || 0)) {
                await sock.sendMessage(from, { text: "😎 Você não está preso!" });
                break;
              }

              const agora = Date.now();


              // chance de fuga 40%
              const sucesso = Math.random() < 0.4;

              if (sucesso) {
                // fugiu: é liberado, porém paga penalidade (saldo zera)
                user.preso = false;
                user.prisao_ate = 0;
                user.saldo = 0;
                user.nextFuga = 0;
                updateUser(number, user);

                await sock.sendMessage(from, {
                  text: `🏃‍♂️💨 *FUGA BEM-SUCEDIDA!*\nVocê fugiu da prisão, mas perdeu todo seu saldo como penalidade.\n💰 Saldo atual: 0`
                });
              } else {
                // falhou: adiciona 3 minutos à pena e seta cooldown de 2 minutos para próxima tentativa
                const adicional = 3 * 60 * 1000; // 3 minutos
                user.prisao_ate = (user.prisao_ate && user.prisao_ate > agora) ? user.prisao_ate + adicional : agora + adicional;
                user.nextFuga = agora + 2 * 60 * 1000; // 2 minutos até tentar de novo
                updateUser(number, user);

                await sock.sendMessage(from, {
                  text: `🚔 *FUGA FALHOU!*\nA pena foi aumentada em 3 minutos. Você pode tentar novamente em 2 minutos.`
                });
              }

              break;
            }


// ---------------- FARM ----------------
case text.startsWith("/farm"): {

  const userId = number;
  const user = getUser(userId);

  // Verifica se está preso
  if (user.preso && Date.now() < (user.prisao_ate || 0)) {
    await sock.sendMessage(from, { text: "🚔 Você está preso e não pode farmar!" });
    break;
  }

  // Se digitar só /farm → mostra opções
  if (text.trim() === "/farm") {
    await sock.sendMessage(from, {
      text:
`🌾 *MENU DE FARM* 🌾

Escolha uma opção:

1️⃣ /farm 1 — *Floresta Sombria*  
💰 Recompensa: +300  
⏳ Tempo: 5 minutos

2️⃣ /farm 2 — *Montanha de Cristais*  
💰 Recompensa: +700  
⏳ Tempo: 10 minutos

3️⃣ /farm 3 — *Templo Abandonado*  
💰 Recompensa: +1500  
⏳ Tempo: 15 minutos

Envie o comando do farm desejado.`
    });
    break;
  }

  // Interpretar /farm X
  const partes = text.split(" ");

  if (partes.length < 2) {
    await sock.sendMessage(from, { text: "❌ Use: */farm 1*, */farm 2* ou */farm 3*" });
    break;
  }

  const escolha = parseInt(partes[1]);

  if (![1, 2, 3].includes(escolha)) {
    await sock.sendMessage(from, { text: "❌ Opção inválida!\nUse: */farm 1*, */farm 2* ou */farm 3*" });
    break;
  }

  // Evitar farm duplo
  if (user.farm_ate && Date.now() < user.farm_ate) {
    const falta = Math.ceil((user.farm_ate - Date.now()) / 1000);
    await sock.sendMessage(from, {
      text: `⏳ Você já está farmando!\nAguarde *${falta}s* para iniciar outro.`
    });
    break;
  }

  // Dados dos farms
  const farms = {
    1: { nome: "Floresta Sombria", recompensa: 300, tempo: 300000 },
    2: { nome: "Montanha de Cristais", recompensa: 700, tempo: 600000 },
    3: { nome: "Templo Abandonado", recompensa: 1500, tempo: 900000 }
  };

  const farm = farms[escolha];

  // Define o fim do farm
  user.farm_ate = Date.now() + farm.tempo;
  updateUser(userId, user);

  await sock.sendMessage(from, {
    text:
`🌾 *FARM INICIADO, @${number}!* 🌾

📍 Local: *${farm.nome}*
💰 Recompensa: *${farm.recompensa}*
⏳ Tempo: *${farm.tempo / 60000}min*

Aguarde...`
  });

  // Conclusão automática após X segundos
  setTimeout(async () => {
    const u = getUser(userId);
    u.saldo += farm.recompensa;
    u.farm_ate = null;
    updateUser(userId, u);

    await sock.sendMessage(from, {
      text:
`🎉 *FARM CONCLUÍDO!*

📍 Local: *${farm.nome}*
💰 Você ganhou: *${farm.recompensa}*
💳 Novo saldo: *${u.saldo}*`
    });
  }, farm.tempo);

  break;
}



// --------------- RECOMPENSA POR MENSAGEM ----------------
case text.length > 0: {
  try {
    const { getUser, updateUser } = require("../database/db");

    const user = getUser(number, nome);
    const agora = Date.now();

    const INTERVALO = 2 * 60 * 1000; // 5 minutos
    const REWARD_MIN = 10;
    const REWARD_MAX = 20;

    // Se já passou o intervalo mínimo desde a última recompensa
    if (agora - (user.lastChatReward || 0) >= INTERVALO) {

      const recompensa = Math.floor(Math.random() * (REWARD_MAX - REWARD_MIN + 1)) + REWARD_MIN;

      const novoSaldo = Number(user.saldo) + recompensa;

      updateUser(number, {
        saldo: novoSaldo,
        lastChatReward: agora
      });

      console.log(`Recompensa: ${number} ganhou +${recompensa} por atividade.`);
    }

  } catch (e) {
    console.error("Erro na recompensa por mensagem:", e);
  }

  break;
}

          } // end switch
        } catch (errMsg) {
          // pega erros por mensagem — evita crash completo
          console.error("Erro processando uma mensagem:", errMsg);
          try {
            // tenta avisar de erro no chat, sem crashar se o sendMessage falhar
            await sock.sendMessage(
              msg.key?.remoteJid || msg.key?.from || "status@broadcast",
              { text: "❌ Ocorreu um erro ao processar sua mensagem. Tente novamente." }
            );
          } catch (e) {
            console.error("Falha ao notificar usuário sobre erro:", e);
          }
        }
      } // end for messages
    } // end if type
  }); // end messages.upsert

  // bloco de código responsável pela reconexão com o websocket
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) qrcode.generate(qr, { small: true });

    if (connection === "close") {
      // auditoria de desconexão
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !==
        DisconnectReason.loggedOut;

      console.log(
        "❌ conexão encerrada. ",
        shouldReconnect == true
          ? "reconectando"
          : "reconexão automática está desativada"
      );

      if (shouldReconnect) require("./main")();
    }

    if (connection === "open") {
      console.log("✅ Conectado ao WhatsApp!");
    }
  });
}

module.exports = eventsConfig;
