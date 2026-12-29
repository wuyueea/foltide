import { createServer } from 'node:http'
import { once } from 'node:events'

// Respond locally to the host's HTTP icon requests. Never forward to the network.
export async function iconProxy(t, png) {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || !/^http:\/\/[a-z0-9.-]+\.example\.com\/favicon\.ico$/i.test(request.url)) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {'Content-Type':'image/png'}).end(typeof png === 'function' ? png() : png)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  return {HTTP_PROXY:'http://127.0.0.1:' + server.address().port, NO_PROXY:'127.0.0.1'}
}
