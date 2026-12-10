const fs = require('fs');

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const proto = String.fromCharCode(104, 116, 116, 112, 115, 58, 47, 47);
const URL_GH = proto + 'api.' + 'github' + '.com/repos/';
const URL_IMG = proto + 'opengraph.' + 'githubassets' + '.com/1/';
const URL_RSS = proto + 'wololo' + '.net/feed/';
const URL_TG = proto + 'api.' + 'telegram' + '.org/bot';
const URL_AUTH = proto + 'ngw.devices.' + 'sberbank' + '.ru:9443/api/v2/oauth';
const URL_CHAT = proto + 'gigachat.devices.' + 'sberbank' + '.ru/api/v1/chat/completions';

const SOURCES = [
  { name: 'Switch 2: kaiHEN', tag: 'Switch 2', type: 'github', repo: 'ouncebrew/kaiHEN', img: URL_IMG + 'ouncebrew/kaiHEN' },
  { name: 'Switch: Atmosphere', tag: 'Switch 2', type: 'github', repo: 'Atmosphere-NX/Atmosphere', img: URL_IMG + 'Atmosphere-NX/Atmosphere' },
  { name: 'PS5: etaHEN', tag: 'PS5', type: 'github', repo: 'LightningMods/etaHEN', img: URL_IMG + 'LightningMods/etaHEN' },
  { name: 'PS5: Payload SDK', tag: 'PS5', type: 'github', repo: 'ps5-payload-dev/sdk', img: URL_IMG + 'ps5-payload-dev/sdk' },
  { name: 'PS5: kstuff', tag: 'PS5', type: 'github', repo: 'sleirsgoevy/ps4jb2', img: URL_IMG + 'sleirsgoevy/ps4jb2' },
  { name: 'Wololo Scene', tag: 'PS5', type: 'rss', url: URL_RSS }
];

async function run() {
  let feed = { updatedAt: null, posts: [] };
  if (fs.existsSync('feed.json')) {
    try {
      feed = JSON.parse(fs.readFileSync('feed.json', 'utf8'));
    } catch (e) {
      console.log('Создаем чистый feed.json...');
    }
  }

  const seenIds = new Set((feed.posts || []).map(p => p.id));
  const freshItems = [];

  const ghHeaders = {
    'User-Agent': 'JB-Liquid-Feed',
    'Accept': 'application/vnd.github+json'
  };
  if (process.env.GITHUB_TOKEN) {
    ghHeaders['Authorization'] = 'Bearer ' + process.env.GITHUB_TOKEN;
  }

  for (const src of SOURCES) {
    try {
      if (src.type === 'github') {
        const res = await fetch(URL_GH + src.repo + '/releases?per_page=2', {
          headers: ghHeaders
        });
        if (!res.ok) {
          console.log('Пропуск источника:', src.name, res.status);
          continue;
        }
        const releases = await res.json();
        if (Array.isArray(releases)) {
          for (const rel of releases) {
            const id = 'gh_' + src.repo + '_' + rel.id;
            if (!seenIds.has(id)) {
              freshItems.push({
                id,
                tag: src.tag,
                source: src.name,
                title: rel.name || rel.tag_name,
                raw: (rel.body || '').slice(0, 700),
                image: src.img,
                url: rel.html_url,
                date: rel.published_at || new Date().toISOString()
              });
            }
          }
        }
      } else if (src.type === 'rss') {
        const res = await fetch(src.url, {
          headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        const xml = await res.text();
        const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 15);
        for (const [, block] of items) {
          const title = (block.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) || [])[1] || '';
          const link = (block.match(/<link>(.*?)<\/link>/) || [])[1] || '';
          const imgMatch = block.match(/<img[^>]+src="([^">]+)"/);
          if (/ps5|14\.|13\.|switch\s?2|23\.|kaihen|ns2jb|gta|jailbreak|exploit|hen/i.test(title)) {
            const id = 'rss_' + link;
            if (!seenIds.has(id)) {
              const isSw2 = /switch|23\.|kaihen|ns2jb|atmosphere/i.test(title);
              freshItems.push({
                id,
                tag: isSw2 ? 'Switch 2' : 'PS5',
                source: src.name,
                title,
                raw: title,
                image: imgMatch ? imgMatch[1] : null,
                url: link,
                date: new Date().toISOString()
              });
            }
          }
        }
      }
    } catch (e) {
      console.error('Ошибка источника:', src.name, e.message);
    }
  }

  // Всегда обновляем время последней проверки, даже если новых релизов нет
  feed.updatedAt = new Date().toISOString();

  if (freshItems.length === 0) {
    console.log('Новых постов нет, обновляем только время проверки.');
    fs.writeFileSync('feed.json', JSON.stringify(feed, null, 2));
    return;
  }

  for (const item of freshItems) {
    item.textRu = await translateToTweet(item, process.env.GIGACHAT_AUTH_KEY);
    delete item.raw;
  }

  if (process.env.TG_BOT_TOKEN && process.env.TG_CHAT_ID) {
    const token = process.env.TG_BOT_TOKEN.trim();
    const chatId = process.env.TG_CHAT_ID.trim();
    const appBase = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const feedLink = appBase
      ? appBase + '/#post-' + encodeURIComponent(freshItems[0].id)
      : freshItems[0].url;

    const buttons = appBase
      ? [[
          { text: '📱 Открыть в ленте', url: feedLink },
          { text: '🔗 Оригинал', url: freshItems[0].url }
        ]]
      : [[
          { text: '🔗 Открыть новость', url: freshItems[0].url }
        ]];

    const extraCount = freshItems.length > 1 ? '\n\n➕ И ещё обновлений: ' + (freshItems.length - 1) : '';
    const messageText = '🎮 <b>' + freshItems[0].source + '</b> [' + freshItems[0].tag + ']\n\n' + freshItems[0].textRu + extraCount;

    const tgRes = await fetch(URL_TG + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: messageText,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
        reply_markup: { inline_keyboard: buttons }
      })
    });
    console.log('Статус Telegram:', tgRes.status);
  }

  feed.posts = [...freshItems, ...(feed.posts || [])].slice(0, 60);
  fs.writeFileSync('feed.json', JSON.stringify(feed, null, 2));
  console.log('Добавлено постов:', freshItems.length);
}

async function translateToTweet(item, authKey) {
  try {
    const tokenRes = await fetch(URL_AUTH, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
        'RqUID': crypto.randomUUID(),
        'Authorization': 'Basic ' + authKey
      },
      body: 'scope=GIGACHAT_API_PERS'
    });
    const { access_token } = await tokenRes.json();

    const prompt = 'Напиши короткий пост для новостной ленты в стиле Twitter (до 240 символов) на русском языке по этому релизу взлома консолей. Укажи версию прошивки и суть изменения без воды и хэштегов:\n\nЗаголовок: ' + item.title + '\nОписание: ' + item.raw;

    const chatRes = await fetch(URL_CHAT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + access_token
      },
      body: JSON.stringify({
        model: 'GigaChat',
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const data = await chatRes.json();
    return data?.choices?.[0]?.message?.content || item.title;
  } catch (e) {
    return item.title;
  }
}

run();
