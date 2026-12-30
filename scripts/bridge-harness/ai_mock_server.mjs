import http from "node:http"
import fs from "node:fs"

const logPath = process.argv[2]
const portFile = process.argv[3]
const port6File = process.argv[4] || ""

function logRequest(req, body) {
  fs.appendFileSync(logPath, JSON.stringify({
    method: req.method,
    url: req.url,
    host: req.headers.host || "",
    headers: req.headers,
    body,
  }) + "\n")
}

function sendSsePieces(res, pieces, delayMs) {
  let index = 0
  let closed = false
  res.on("close", () => { closed = true })
  const timer = setInterval(() => {
    if (closed || res.destroyed) { clearInterval(timer); return }
    if (index >= pieces.length) { clearInterval(timer); res.end(); return }
    res.write(pieces[index++])
  }, delayMs)
}

const server = http.createServer((req, res) => {
  const chunks = []
  req.on("data", (chunk) => chunks.push(chunk))
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8")
    logRequest(req, body)
    const url = req.url || ""
    if (url === "/v1/chat/completions") {
      res.writeHead(200, {"Content-Type": "text/event-stream", "Cache-Control": "no-cache"})
      const text = "data: {\"choices\":[{\"delta\":{\"content\":\"你好，\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"世界\"}}]}\n\ndata: [DONE]\n\n"
      const raw = Buffer.from(text, "utf8")
      const pieces = []
      for (let i = 0; i < raw.length; i += 13) pieces.push(raw.subarray(i, Math.min(raw.length, i + 13)))
      sendSsePieces(res, pieces, 8)
      return
    }
    if (url === "/json/chat/completions") {
      const payload = JSON.stringify({choices: [{message: {content: "普通响应"}}]})
      res.writeHead(200, {"Content-Type": "application/json"})
      res.end(payload)
      return
    }
    if (url === "/echo/chat/completions") {
      res.writeHead(200, {"Content-Type": "application/json"})
      res.end(JSON.stringify({choices: [{message: {content: "echo"}}]}))
      return
    }
    if (url === "/slow/chat/completions") {
      res.writeHead(200, {"Content-Type": "text/event-stream", "Cache-Control": "no-cache"})
      res.write("data: {\"choices\":[{\"delta\":{\"content\":\"首块\"}}]}\n\n")
      const timer = setTimeout(() => { if (!res.destroyed) res.end("data: [DONE]\n\n") }, 8000)
      res.on("close", () => clearTimeout(timer))
      return
    }
    if (url === "/stall/chat/completions") {
      res.writeHead(200, {"Content-Type": "text/event-stream", "Cache-Control": "no-cache"})
      res.write("data: {\"choices\":[{\"delta\":{\"content\":\"先到\"}}]}\n\n")
      const timer = setTimeout(() => { if (!res.destroyed) res.end("data: [DONE]\n\n") }, 8000)
      res.on("close", () => clearTimeout(timer))
      return
    }
    if (url === "/hang/chat/completions") {
      const timer = setTimeout(() => {
        if (res.destroyed) return
        res.writeHead(200, {"Content-Type": "application/json"})
        res.end("{\"choices\":[{\"message\":{\"content\":\"late\"}}]}")
      }, 8000)
      res.on("close", () => clearTimeout(timer))
      return
    }
    if (url === "/error/chat/completions") {
      res.writeHead(500, {"Content-Type": "application/json"})
      res.end("{\"error\":\"server-secret-should-not-leak\"}")
      return
    }
    if (url === "/redirect/chat/completions") {
      res.writeHead(302, {"Location": "/v1/chat/completions"})
      res.end("redirect-body-should-not-leak")
      return
    }
    if (url === "/big/chat/completions") {
      res.writeHead(200, {"Content-Type": "application/json"})
      const head = Buffer.from("{\"choices\":[{\"message\":{\"content\":\"", "utf8")
      const tail = Buffer.from("\"}}]}", "utf8")
      res.write(head)
      const chunk = Buffer.alloc(64 * 1024, 0x41)
      let written = 0
      const target = 1024 * 1024 + 512
      const timer = setInterval(() => {
        if (res.destroyed) { clearInterval(timer); return }
        const left = target - written
        if (left <= 0) { clearInterval(timer); res.end(tail); return }
        const piece = chunk.subarray(0, Math.min(chunk.length, left))
        res.write(piece)
        written += piece.length
      }, 2)
      res.on("close", () => clearInterval(timer))
      return
    }
    res.writeHead(404, {"Content-Type": "text/plain"})
    res.end("not found")
  })
})

server.listen(0, "127.0.0.1", () => {
  fs.writeFileSync(portFile, String(server.address().port))
})

if (port6File) {
  const server6 = http.createServer((req, res) => {
    const chunks = []
    req.on("data", (chunk) => chunks.push(chunk))
    req.on("end", () => {
      logRequest(req, Buffer.concat(chunks).toString("utf8"))
      res.writeHead(200, {"Content-Type": "application/json"})
      res.end(JSON.stringify({choices: [{message: {content: "ipv6"}}]}))
    })
  })
  server6.on("error", () => {})
  server6.listen(0, "::1", () => {
    try { fs.writeFileSync(port6File, String(server6.address().port)) } catch {}
  })
}
