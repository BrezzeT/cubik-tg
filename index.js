const { Bot, InlineKeyboard } = require("grammy");
const fs = require("fs");
const path = require("path");
const http = require("http");

const BOT_TOKEN = process.env.BOT_TOKEN || "8642440531:AAEJ_RvSyPtl0WfI_BKG2ICQrsnbYhuwocI";
const bot = new Bot(BOT_TOKEN);

// Простий HTTP сервер для проходження перевірки порту на Render.com
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("Bot is running!");
}).listen(PORT, () => {
  console.log(`HTTP сервер запущено на порту ${PORT}`);
});

const STATS_FILE = path.join(__dirname, "stats.json");

function loadStats() {
  try {
    if (fs.existsSync(STATS_FILE)) {
      return JSON.parse(fs.readFileSync(STATS_FILE, "utf-8"));
    }
  } catch (e) {
    console.error("Помилка читання stats.json:", e);
  }
  return {};
}

function saveStats(stats) {
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2), "utf-8");
  } catch (e) {
    console.error("Помилка запису stats.json:", e);
  }
}

let statsData = loadStats();

function updateStats(player, outcome) {
  const id = String(player.id);
  if (!statsData[id]) {
    statsData[id] = {
      id: player.id,
      name: player.first_name || "Гравець",
      wins: 0,
      losses: 0,
      draws: 0,
      total: 0,
    };
  }

  statsData[id].name = player.first_name || statsData[id].name;
  statsData[id].total += 1;

  if (outcome === "win") statsData[id].wins += 1;
  else if (outcome === "loss") statsData[id].losses += 1;
  else if (outcome === "draw") statsData[id].draws += 1;

  saveStats(statsData);
}

function getSortedPlayers() {
  return Object.values(statsData).sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    return b.total - a.total;
  });
}

// Функція для автовидалення повідомлень
function autoDelete(chatId, messageId, delayMs = 60000) {
  setTimeout(() => {
    bot.api.deleteMessage(chatId, messageId).catch(() => {});
  }, delayMs);
}

const activeDuels = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

bot.command("duel", async (ctx) => {
  if (ctx.chat.type === "private") {
    const msg = await ctx.reply("Пиши в групу, сам із собою грати зібрався чи шо?");
    autoDelete(ctx.chat.id, msg.message_id, 7000);
    return;
  }

  const challenger = ctx.from;
  const replyTarget = ctx.message.reply_to_message?.from;

  if (replyTarget && (replyTarget.id === challenger.id || replyTarget.is_bot)) {
    const msg = await ctx.reply("Сам себе чи бота викликати не можна)");
    autoDelete(ctx.chat.id, msg.message_id, 7000);
    return;
  }

  const duelId = `${ctx.chat.id}_${Date.now()}`;
  activeDuels.set(duelId, {
    challenger,
    target: replyTarget || null,
  });

  const keyboard = new InlineKeyboard().text("Прийняти виклик 🎲", `accept_${duelId}`);

  const msgText = replyTarget
    ? `${challenger.first_name} кличе ${replyTarget.first_name} на дуель на кубиках.`
    : `${challenger.first_name} шукає, з ким зіграти на кубиках. Хто ризикне?`;

  await ctx.reply(msgText, { reply_markup: keyboard });
});

bot.callbackQuery(/^accept_/, async (ctx) => {
  const duelId = ctx.callbackQuery.data.replace("accept_", "");
  const duel = activeDuels.get(duelId);

  if (!duel) {
    return ctx.answerCallbackQuery({ text: "Дуель вже закінчилась або пропала." });
  }

  const opponent = ctx.from;

  if (opponent.id === duel.challenger.id) {
    return ctx.answerCallbackQuery({ text: "Ти ж сам це створив, куди ти тиснеш)", show_alert: true });
  }

  if (duel.target && opponent.id !== duel.target.id) {
    return ctx.answerCallbackQuery({ text: "Викликали не тебе, не лізь)", show_alert: true });
  }

  activeDuels.delete(duelId);
  await ctx.answerCallbackQuery({ text: "Погнали!" });

  await ctx.editMessageText(
    `Заруба: ${duel.challenger.first_name} проти ${opponent.first_name}\n\nКидає ${duel.challenger.first_name}...`
  );

  // Кидок першого
  const roll1 = await ctx.replyWithDice("🎲");
  await sleep(3500);

  await ctx.editMessageText(
    `Заруба: ${duel.challenger.first_name} проти ${opponent.first_name}\n\nКидає ${opponent.first_name}...`
  );

  // Кидок другого
  const roll2 = await ctx.replyWithDice("🎲");
  await sleep(3500);

  const val1 = roll1.dice.value;
  const val2 = roll2.dice.value;

  let resultText = `Заруба: ${duel.challenger.first_name} проти ${opponent.first_name}\nРахунок: ${val1} : ${val2}\n\n`;

  if (val1 > val2) {
    resultText += `Забрав ${duel.challenger.first_name}!`;
    updateStats(duel.challenger, "win");
    updateStats(opponent, "loss");
  } else if (val2 > val1) {
    resultText += `Забрав ${opponent.first_name}!`;
    updateStats(opponent, "win");
    updateStats(duel.challenger, "loss");
  } else {
    resultText += "Нічия, перекидайте.";
    updateStats(duel.challenger, "draw");
    updateStats(opponent, "draw");
  }

  await ctx.editMessageText(resultText);
});

bot.command(["top", "leaderboard"], async (ctx) => {
  const players = getSortedPlayers();

  if (players.length === 0) {
    const msg = await ctx.reply("У топі поки пусто. Зіграйте: /duel");
    autoDelete(ctx.chat.id, msg.message_id, 15000);
    return;
  }

  const top10 = players.slice(0, 10);
  let text = "Топ дуелянтів:\n";

  top10.forEach((p, i) => {
    const wr = p.total > 0 ? Math.round((p.wins / p.total) * 100) : 0;
    text += `${i + 1}. ${p.name} — ${p.wins} перемог (${p.total} ігор, ${wr}%)\n`;
  });

  const myIndex = players.findIndex((p) => String(p.id) === String(ctx.from.id));
  if (myIndex !== -1) {
    const me = players[myIndex];
    text += `\nТвоє місце: ${myIndex + 1} (${me.wins} перемог)`;
  }

  const msg = await ctx.reply(text);
  autoDelete(ctx.chat.id, msg.message_id, 60000);
});

bot.command(["stats", "profile"], async (ctx) => {
  const target = ctx.message.reply_to_message?.from || ctx.from;
  const userStats = statsData[String(target.id)];

  if (!userStats || userStats.total === 0) {
    const replyText =
      target.id === ctx.from.id
        ? `${target.first_name}, ти ще не грав. Пиши /duel`
        : `У ${target.first_name} ще немає ігор.`;
    const msg = await ctx.reply(replyText);
    autoDelete(ctx.chat.id, msg.message_id, 15000);
    return;
  }

  const players = getSortedPlayers();
  const rank = players.findIndex((p) => String(p.id) === String(target.id)) + 1;
  const wr = userStats.total > 0 ? Math.round((userStats.wins / userStats.total) * 100) : 0;

  const text =
    `Статистика: ${userStats.name}\n` +
    `Місце в топі: #${rank}\n` +
    `Перемог: ${userStats.wins}\n` +
    `Поразок: ${userStats.losses}\n` +
    `Нічиїх: ${userStats.draws}\n` +
    `Всього ігор: ${userStats.total} (${wr}% виграшів)`;

  const msg = await ctx.reply(text);
  autoDelete(ctx.chat.id, msg.message_id, 45000);
});

bot.start();
console.log("Бот працює.");