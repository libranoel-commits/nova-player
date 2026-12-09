// Proxy CORS para Nova Player. Requiere Node.js 18+
// Instala: npm init -y && npm install express
// Ejecuta: node server.js
// Opcional: ALLOWED_HOSTS=ejemplo.com,cdn.ejemplo.com node server.js
// Si ALLOWED_HOSTS no se define, se rechazan las solicitudes por seguridad.

const express = require("express");
const https = require("https");
const http = require("http");
const { URL } = require("url");

const app = express();
const PORT = process.env.PORT || 3000;
const allowedHosts = (process.env.ALLOWED_HOSTS || "")
  .split(",").map(x => x.trim().toLowerCase()).filter(Boolean);

app.use(express.static(__dirname));

function permitted(target) {
  return ["http:", "https:"].includes(target.protocol) &&
    allowedHosts.some(host => target.hostname === host || target.hostname.endsWith("." + host));
}

function proxyUrl(target) {
  return "/proxy?url=" + encodeURIComponent(target.toString());
}

app.get("/proxy", (req, res) => {
  let target;
  try { target = new URL(req.query.url); }
  catch { return res.status(400).send("URL inválida"); }

  if (!permitted(target)) return res.status(403).send("Dominio no autorizado. Configura ALLOWED_HOSTS.");
  const client = target.protocol === "https:" ? https : http;

  const request = client.get(target, {
    headers: { "User-Agent": "NovaPlayer/1.0", "Accept": "*/*" },
    timeout: 20000
  }, upstream => {
    res.status(upstream.statusCode || 502);
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.set("Access-Control-Allow-Headers", "*");

    const type = String(upstream.headers["content-type"] || "");
    if (/mpegurl|m3u8|text\/plain/i.test(type) || /\.m3u8?(\?|$)/i.test(target.pathname)) {
      let body = "";
      upstream.setEncoding("utf8");
      upstream.on("data", chunk => body += chunk);
      upstream.on("end", () => {
        const rewritten = body.split(/\r?\n/).map(line => {
          const s = line.trim();
          if (!s || s.startsWith("#")) return line;
          try { return proxyUrl(new URL(s, target)); } catch { return line; }
        }).join("\n");
        res.type("application/vnd.apple.mpegurl").send(rewritten);
      });
    } else {
      if (upstream.headers["content-type"]) res.set("Content-Type", upstream.headers["content-type"]);
      upstream.pipe(res);
    }
  });
  request.on("timeout", () => request.destroy(new Error("timeout")));
  request.on("error", err => { if (!res.headersSent) res.status(502).send("Error del servidor remoto: " + err.message); });
});

app.options("/proxy", (_req, res) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.set("Access-Control-Allow-Headers", "*");
  res.sendStatus(204);
});

app.listen(PORT, "0.0.0.0", () => console.log(`Nova Player disponible en el puerto ${PORT}`));
