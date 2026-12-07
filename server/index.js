import "dotenv/config";
import express from "express";
import multer from "multer";
import { randomUUID } from "crypto";

// ВРЕМЕННО, только для MVP: сертификаты Сбера не всегда есть в Node.
// Для финальной версии лучше установить корневой сертификат Минцифры
// и запускать сервер с NODE_EXTRA_CA_CERTS=путь/к/сертификату.crt,
// а эту строку удалить.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const OAUTH_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth";
const API_URL = "https://api.giga.chat/v1";
const MODEL = process.env.GIGACHAT_MODEL || "GigaChat-2-Max";
const PORT = process.env.PORT || 3001;

if (!process.env.GIGACHAT_AUTH_KEY) {
  console.error("Нет GIGACHAT_AUTH_KEY в файле .env");
  process.exit(1);
  console.log("Ключ начинается с:", process.env.GIGACHAT_AUTH_KEY.slice(0, 8));
}

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // лимит GigaChat на картинку — 15 МБ
});

// ---------- 1. Токен доступа (живёт 30 минут, кэшируем) ----------
let token = null;
let tokenExpiresAt = 0;

async function getToken() {
  if (token && Date.now() < tokenExpiresAt) return token;

  const r = await fetch(OAUTH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      RqUID: randomUUID(),
      Authorization: `Basic ${process.env.GIGACHAT_AUTH_KEY}`,
    },
    body: new URLSearchParams({ scope: "GIGACHAT_API_PERS" }),
  });

  if (!r.ok) {
    throw new Error(`Ошибка получения токена (${r.status}): ${await r.text()}`);
  }
  const data = await r.json();
  token = data.access_token;
  tokenExpiresAt = Date.now() + 25 * 60 * 1000; // обновим чуть раньше срока
  return token;
}

// ---------- 2. Загрузка фото в GigaChat ----------
async function uploadImage(file, accessToken) {
  const form = new FormData();
  form.append(
    "file",
    new Blob([file.buffer], { type: file.mimetype }),
    file.mimetype === "image/png" ? "photo.png" : "photo.jpg",
  );
  form.append("purpose", "general");

  const r = await fetch(`${API_URL}/files`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!r.ok) {
    throw new Error(`Ошибка загрузки фото (${r.status}): ${await r.text()}`);
  }
  const data = await r.json();
  return data.id;
}

// ---------- 3. Запрос к модели ----------
function buildPrompt(category, difficulty) {
  return `Ты — шеф-повар. На фото продукты (холодильник, полка или стол).
Сначала определи, какие продукты видны на фото.
Затем предложи 5 рецептов из этих продуктов.
Категория блюд: ${category}.
Максимальная сложность: ${difficulty} (1 — очень просто, 2 — средне, 3 — сложно).
Соль, перец, воду и растительное масло считай всегда имеющимися, их не указывай в "missing".
Ответь ТОЛЬКО валидным JSON, без пояснений и без markdown, строго в таком формате:
{"products":["яблоко"],"recipes":[{"title":"Название блюда","category":"${category}","difficulty":2,"time_min":20,"have":["яблоко"],"missing":["мёд"],"steps":["Подробный первый шаг","Подробный второй шаг","Подробный третий шаг"]}]}
Требования: difficulty — только число 1, 2 или 3. В steps должно быть от 3 до 6 шагов, каждый шаг — полное предложение с конкретным действием, пустых шагов быть не должно.`;
}

async function askModel(fileId, prompt, accessToken) {
  const r = await fetch(`${API_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.3,
      messages: [{ role: "user", content: prompt, attachments: [fileId] }],
    }),
  });
  if (!r.ok) {
    throw new Error(`Ошибка модели (${r.status}): ${await r.text()}`);
  }
  const data = await r.json();
  return data.choices[0].message.content;
}

function extractJson(text) {
  const start = text.indexOf("{");
  if (start === -1) {
    throw new Error("Модель вернула не JSON: " + text.slice(0, 300));
  }
  let s = text
    .slice(start)
    .trim()
    .replace(/```\s*$/, "")
    .trim();

  // Сначала пробуем как есть
  try {
    return JSON.parse(s);
  } catch {
    // Модель иногда забывает закрывающие скобки — дописываем недостающие
  }

  const stack = [];
  let inString = false;
  let escaped = false;
  for (const ch of s) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  if (inString) s += '"';
  s += stack.reverse().join("");

  return JSON.parse(s);
}

// ---------- 4. Наш единственный маршрут ----------
app.post("/api/analyze", upload.single("photo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Фото не передано" });

    const category = req.body.category || "любое блюдо";
    const difficulty = req.body.difficulty || "3";

    const accessToken = await getToken();
    const fileId = await uploadImage(req.file, accessToken);
    const answer = await askModel(
      fileId,
      buildPrompt(category, difficulty),
      accessToken,
    );

    console.log("--- Ответ модели ---\n", answer);
    res.json(extractJson(answer));

    // убираем фото из хранилища GigaChat (если не получится — не страшно)
    fetch(`${API_URL}/files/${fileId}/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => {});
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => console.log(`Сервер запущен: http://localhost:${PORT}`));
