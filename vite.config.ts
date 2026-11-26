import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'

function adminRoot(): Plugin {
  const redirect: Connect.NextHandleFunction = (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next()
    const url = request.url ?? ''
    const separator = url.indexOf('?')
    const pathname = separator === -1 ? url : url.slice(0, separator)
    const query = separator === -1 ? '' : url.slice(separator)
    const destination = pathname === '/' ? '/admin/' : ['/admin', '/party', '/downloads'].includes(pathname) ? pathname + '/' : ''
    if (!destination) return next()
    response.writeHead(302, { Location: destination + query }).end()
  }
  return {
    name: 'singverse-admin-root',
    configureServer(server) { server.middlewares.use(redirect) },
    configurePreviewServer(server) { server.middlewares.use(redirect) },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'SINGVERSE_')
  const proxy = { '/api': { target: env.SINGVERSE_DEV_BACKEND || 'http://127.0.0.1:8080' } }

  return {
    base: './',
    define: { __APP_VERSION__: JSON.stringify(env.SINGVERSE_VERSION || '0.0.0') },
    appType: 'mpa',
    plugins: [adminRoot(), react(), tailwindcss(), {
      name: 'singverse-party-content-security-policy',
      apply: 'build',
      transformIndexHtml(_html, { path }) {
        if (path !== '/party/index.html') return
        return [{
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: "default-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'self'; object-src 'none'",
          },
          injectTo: 'head-prepend',
        }]
      },
    }],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { host: '127.0.0.1', port: 5175, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 4175, strictPort: true, proxy },
    build: {
      manifest: true,
      rolldownOptions: {
        input: {
          admin: fileURLToPath(new URL('./admin/index.html', import.meta.url)),
          downloads: fileURLToPath(new URL('./downloads/index.html', import.meta.url)),
          party: fileURLToPath(new URL('./party/index.html', import.meta.url)),
        },
      },
    },
  }
})
