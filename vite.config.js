import { defineConfig } from 'vite';
import { createGameServer } from './server/game.js';

// мультиплеер прямо внутри dev-сервера Vite и `vite preview` — тот же порт, путь /mp
const multiplayer = () => ({
  name: 'multiplayer',
  configureServer(server) { if (server.httpServer) createGameServer({ server: server.httpServer }); },
  configurePreviewServer(server) { if (server.httpServer) createGameServer({ server: server.httpServer }); },
});

// base './' — сборку можно положить в любую папку сайта (не только в корень домена)
export default defineConfig({ base: './', plugins: [multiplayer()] });
