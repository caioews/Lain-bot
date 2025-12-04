// libs externas
const qrcode = require("qrcode-terminal");
const mime = require("mime-types");

// libs node
const raiz = require("../root");
const fs = require("fs");
const path = require("path");

// baileys
const { DisconnectReason } = require("baileys");

// configurações
const processedMessages = new Set();
const { processResponse } = require("./utils/waitMessage");

function eventsConfig(sock, saveCreds) {
  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type === "notify" || type === "append") {
      for (const msg of messages) {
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
        const idUnico = msg.key.participant;

        if (processedMessages.has(idMensagem)) continue;
        processedMessages.add(idMensagem);

        let number;
        if (msg.key.participant) {
          number = msg.key.participantAlt.split("@")[0];
        } else if (msg.key.remoteJid && msg.key.remoteJid.includes("@")) {
          number = msg.key.remoteJid.split("@")[0];
        }

        if (!text || !from) continue;
        console.log(`${number}: ${text}`);

        const { getUser, updateUser, loadDB } = require("../database/db");

        const userData = getUser(number);

        if (userData.nome !== nome) {
          updateUser(number, { nome: nome });
        }

        const resolveu = processResponse(from, idUnico, text);
        if (resolveu) continue;

        // ---------------- COMANDOS ----------------
        switch (true) {

          case text === "/menu": {
            await sock.sendMessage(from, {
              text:
                "📜 *MENU DO BOT*

" +
                "🪙 /saldo – ver saldo
" +
                "🏆 /rank – ranking global
" +
                "🪙 /flip cara 500 – cara/coroa
" +
                "🎁 /daily – coletar recompensa diária
" +
                "🎲 /dice 500 – apostar no dado
" +
                "🎰 /slot 500 – caça-níquel
" +
                "👤 /perfil – ver perfil completo
" +
                "🧨 /roubar @número 500 – tentar roubar alguém",
            });
            break;
          }

          case text === "/saldo": {
            const user = getUser(number);
            await sock.sendMessage(from, {
              text: `💰 *Saldo atual de ${nome}:*

⭐ ${user.saldo}`,
            });
            break;
          }

          case text === "/rank": {
            const db = loadDB();
            const ranking = Object.entries(db)
              .map(([id, data]) => ({ id, nome: data.nome || "Jogador", saldo: data.saldo || 0 }))
              .sort((a, b) => b.saldo - a.saldo)
              .slice(0, 10);

            let msgRank = "🏆 *RANKING DOS JOGADORES*

";
            ranking.forEach((user, pos) => {
              msgRank += `#${pos + 1} — ${user.nome} | 💰 ${user.saldo}
`;
            });

            await sock.sendMessage(from, { text: msgRank });
            break;
          }

          // ---------------- FLIP ----------------
          case text.startsWith("/flip"): {
            const partes = text.split(" ");
            if (partes.length < 3) {
              await sock.sendMessage(from, { text: "❌ Use: /flip cara 500" });
              break;
            }

            const escolha = partes[1];
            const aposta = parseInt(partes[2]);

            if (!["cara", "coroa"].includes(escolha)) {
              await sock.sendMessage(from, { text: "❌ Escolha cara ou coroa." });
              break;
            }

            const user = getUser(number);
            if (user.saldo < aposta) {
              await sock.sendMessage(from, { text: "❌ Saldo insuficiente." });
              break;
            }

            const resultado = Math.random() < 0.5 ? "cara" : "coroa";
            let ganhou = resultado === escolha;

            user.saldo += ganhou ? aposta : -aposta;
            updateUser(number, user);

            await sock.sendMessage(from, {
              text:
                `🪙 *FLIP*
Escolheu: ${escolha}
Caiu: ${resultado}

` +
                (ganhou ? "🎉 Você ganhou!" : "😢 Você perdeu!") +
                `
💰 Saldo: ${user.saldo}`,
            });
            break;
          }

          // ---------------- DAILY ----------------
          case text === "/daily": {
            const user = getUser(number);
            const agora = Date.now();

            if (user.lastDaily && agora - user.lastDaily < 86400000) {
              const horasRestantes = 24 - Math.floor((agora - user.lastDaily) / 3600000);
              await sock.sendMessage(from, {
                text: `⏳ Você já coletou o daily hoje! Volte em ${horasRestantes}h.`,
              });
              break;
            }

            user.saldo += 300;
            user.lastDaily = agora;
            updateUser(number, user);

            await sock.sendMessage(from, {
              text: `🎁 *Daily coletado!*
Você recebeu ⭐ 300!
💰 Saldo: ${user.saldo}`,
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
                `🎲 *DADO*
Saiu: ${dado}

` +
                (ganhou ? "🎉 Você ganhou!" : "😢 Você perdeu!") +
                `
💰 Saldo: ${user.saldo}`,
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
                `🎰 *SLOT MACHINE*
[ ${r1} | ${r2} | ${r3} ]

` +
                (venceu ? "🎉 JACKPOT!" : "😢 Você perdeu.") +
                `
💰 Saldo: ${user.saldo}`,
            });
            break;
          }

          // ---------------- PERFIL ----------------
          case text === "/perfil": {
