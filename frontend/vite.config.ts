import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'CAMEO',
        short_name: 'CAMEO',
        description: 'Discover creative collaborators through people you know.',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#0e0e0e',
        background_color: '#000000',
        icons: [
          { src: '/icons/cameo-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/cameo-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/cameo-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,png,jpg,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/(?:auth|fastapi)(?:\/|$)/],
      },
    }),
  ],
})
