// libs externas
const qrcode = require("qrcode-terminal");
const mime = require("mime-types");

// libs node
const raiz = require("../root");
const fs = require("fs");
const path = require("path");

//baileys
const { DisconnectReason } = require("baileys");

// configurações
const processedMessages = new Set();
const { processResponse } = require("./utils/waitMessage");

// debugar eventos
const { eventsAudit } = require("./utils/auditEvents");

function eventsConfig(sock, saveCreds) {
  // eventsAudit(sock);

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type === "notify" || type === "append") {
      for (const msg of messages) {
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
          // OBS: participantAlt pode não existir em algumas versões do baileys.
          // Se você encontrar problemas, altere para: msg.key.participant.split("@")[0]
          number = (msg.key.participantAlt || msg.key.participant).split("@")[0];
        } else if (msg.key.remoteJid && msg.key.remoteJid.includes("@")) {
          number = msg.key.remoteJid.split("@")[0];
        }

        // verifica se o texto da mensagem é válido
        if (!text || !from) continue;
        console.log(`${number}: ${text}`);

        // importar banco de dados
        const { getUser, updateUser } = require("../database/db");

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
        // Se preso e tentando outro comando, bloqueia aqui antes do switch
        const agora = Date.now();
        if (userData.preso && agora < (userData.prisao_ate || 0)) {
          // permite apenas comandos específicos
          if (
            !text.startsWith("/fuga") &&
            text !== "/menu" &&
            text !== "/saldo" &&
            text === "/perfil" // note: original had /perfil; allow it
          ) {
            // This condition is wrong because it requires text === "/perfil" to allow only perfil,
            // but we'll instead do a correct check below with an allowed list.
          }

          // allowed commands list
          const allowedWhilePrisoned = ["/menu", "/saldo", "/perfil", "/fuga"];
          const isAllowed = allowedWhilePrisoned.some((cmd) =>
            cmd === text || text.startsWith(cmd + " ")
          );

          if (!isAllowed) {
            const restanteSegundos = Math.max(0, Math.ceil((userData.prisao_ate - agora) / 1000));
            const restanteMin = Math.ceil(restanteSegundos / 60);
            await sock.sendMessage(from, {
              text: `🚔 Você está preso!\n⏳ Tempo restante aproximado: *${restanteMin} minutos*.\n\nUse */fuga* para tentar escapar (cooldown 5 min).`
            });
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

        // ---------------- COMANDOS ----------------
        switch (true) {
          // ---------------- MENU ----------------
          case text === "/menu": {
            await sock.sendMessage(from, {
              text:
                "📜 *MENU DO BOT*\n\n" +
                "🪙 /saldo – ver saldo\n" +
                "🏆 /rank – ranking global\n" +
                "🪙 /flip cara 500 – cara/coroa\n" +
                "🎁 /daily – coletar recompensa diária\n" +
                "🎲 /dice 500 – apostar no dado\n" +
                "🎰 /slot 500 – caça-níquel\n" +
                "👤 /perfil – ver perfil completo\n" +
                "🧨 /steal @número 500 – tentar roubar alguém\n" +
                "🎯 /roleta 500 – tente a sorte"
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
              await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar." });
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

              await sock.sendMessage(from, {
                image: fs.readFileSync(caminhoVitoria),
                caption: `🎉 *VOCÊ GANHOU!*\n\n💰 Ganhou: +${aposta}\n💳 Novo saldo: *${user.saldo}*`
              });
            } else {
              user.saldo -= aposta;
              updateUser(userId, user);

              await sock.sendMessage(from, {
                image: fs.readFileSync(caminhoDerrota),
                caption: `💀 *VOCÊ PERDEU!*\n\n❌ Perdeu: -${aposta}\n💳 Novo saldo: *${user.saldo}*`
              });

              // NOTE: Modelo B prende apenas em caso de crime (/steal), não por apostas.
              // Portanto, não prendemos aqui mesmo que saldo fique negativo.
            }

            break;
          }

          case "imagem": {
            const caminhoImagem = path.join(raiz, "media", "tony.jpg");
            await sock.sendMessage(from, {
              image: fs.readFileSync(caminhoImagem),
              caption: `*aqui está sua imagem senhor*`
            });
            break;
          }

          case "documento": {
            const caminhoPDF = console.log(caminhoPDF);
            const mimeType =
              mime.lookup(caminhoPDF) || "application/octet-stream";
            await sock.sendMessage(from, {
              document: fs.readFileSync(caminhoPDF),
              fileName: path.basename(caminhoPDF),
              mimetype: mimeType,
              caption: `aqui está seu documento senhor`
            });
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

          // ---------------- STEAL (ROUBO) ----------------
          case text.startsWith("/steal"): {
            // comando espera menção: /steal @55119xxxxxxx
            const mencionado = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid;

            if (!mencionado || mencionado.length === 0) {
              await sock.sendMessage(from, { text: "❌ Use: /steal @usuario" });
              break;
            }

            const alvoId = mencionado[0].split("@")[0];
            const ladraoId = number;

            const ladrão = getUser(ladraoId);
            const alvo = getUser(alvoId);

            // não permitir roubar se preso
            if (ladrão.preso && Date.now() < (ladrão.prisao_ate || 0)) {
              await sock.sendMessage(from, { text: "🚔 Você está preso e não pode roubar." });
              break;
            }

            if (!alvo) {
              await sock.sendMessage(from, { text: "❌ O usuário alvo não está registrado." });
              break;
            }

            const chance = Math.random();
            const valorRoubo = Math.floor(Math.random() * 300) + 50; // 50..349

            if (chance < 0.5) {
              // falhou -> multa
              ladrão.saldo -= 100;
              updateUser(ladraoId, ladrão);

              await sock.sendMessage(from, {
                text: `🧨 O roubo falhou!\nVocê pagou *100* de multa.\n💰 Novo saldo: *${ladrão.saldo}*`
              });

              // Modelo B: prender apenas se, após a multa, o saldo ficar negativo
              if (ladrão.saldo < 0) {
                // prender
                const penaMinutos = 5; // tempo base (não muito longo)
                ladrão.preso = true;
                ladrão.prisao_ate = Date.now() + penaMinutos * 60 * 1000;
                // proibimos tentativa de fuga imediata — seta cooldown
                ladrão.nextFuga = Date.now() + 5 * 60 * 1000;
                updateUser(ladraoId, ladrão);

                await sock.sendMessage(from, {
                  text: `🚨 Você foi preso por tentar roubar e ficar negativo!\n⛓️ Pena: ${penaMinutos} minutos.\nUse /fuga para tentar escapar (cooldown 5 min).`
                });
              }

            } else {
              // sucesso
              const real = Math.min(alvo.saldo, valorRoubo);
              alvo.saldo -= real;
              ladrão.saldo += real;

              // salvar
              updateUser(ladraoId, ladrão);
              updateUser(alvoId, alvo);

              await sock.sendMessage(from, {
                text: `🧨 *ROUBO BEM-SUCEDIDO!*\nVocê roubou *${real}* de ${alvo.nome || alvoId}!\n💰 Seu novo saldo: *${ladrão.saldo}*`
              });
            }

            break;
          }

          // ---------------- DAILY ----------------
          case text === "/daily": {
            const user = getUser(number);

            // não permitir daily se preso
            if (user.preso && Date.now() < (user.prisao_ate || 0)) {
              await sock.sendMessage(from, { text: "🚔 Você está preso e não pode coletar daily." });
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

            user.saldo += 300;
            user.lastDaily = agora;
            updateUser(number, user);

            await sock.sendMessage(from, {
              text: `🎁 *Daily coletado!*\nVocê recebeu ⭐ 300!\n💰 Saldo: ${user.saldo}`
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
              await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar." });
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
              await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar." });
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
              await sock.sendMessage(from, { text: "🚔 Você está preso e não pode apostar." });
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

            // cooldown entre tentativas de fuga
            if (user.nextFuga && agora < user.nextFuga) {
              const minutos = Math.ceil((user.nextFuga - agora) / 60000);
              await sock.sendMessage(from, { text: `⏳ Você só poderá tentar fugir novamente em ${minutos} minutos.` });
              break;
            }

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
              // falhou: adiciona 3 minutos à pena e seta cooldown de 5 minutos para próxima tentativa
              const adicional = 3 * 60 * 1000; // 3 minutos
              user.prisao_ate = (user.prisao_ate && user.prisao_ate > agora) ? user.prisao_ate + adicional : agora + adicional;
              user.nextFuga = agora + 5 * 60 * 1000; // 5 minutos até tentar de novo
              updateUser(number, user);

              await sock.sendMessage(from, {
                text: `🚔 *FUGA FALHOU!*\nA pena foi aumentada em 3 minutos. Você pode tentar novamente em 5 minutos.`
              });
            }

            break;
          }

        } // end switch
      } // end for messages
    } // end if type
  }); // end messages.upsert

  // bloco de código responsável pela reconexão com o websocket
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) qrcode.generate(qr, { small: true });

    if (connection === "close") {
      // auditoria de desconexão
      // console.log("❌ Conexão encerrada. Verificando motivo...");
      // console.log(
      //   `📡 Auditoria de Desconexão: ${JSON.stringify(update, null, 2)}`
      // );
      // console.log(
      //   `📡 Auditoria de Desconexão: ${JSON.stringify(lastDisconnect, null, 2)}`
      // );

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
