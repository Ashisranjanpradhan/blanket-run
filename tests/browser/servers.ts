import { once } from 'node:events';
import { createRequire } from 'node:module';
import { tsImport } from 'tsx/esm/api';
import { pathToFileURL } from 'node:url';
import type { Server } from 'node:http';

export default async function start() {
  Object.assign(process.env, {
    PORT: '3891',
    REQUIRE_HANDOVER_CODE: 'false',
    SAM_MODEL_ID: '',
    LEASE_MINUTES: '45',
    VITE_LOCAL_MODE: 'true',
    VITE_API_URL: 'http://127.0.0.1:3891',
    VITE_USER_POOL_ID: '',
    VITE_USER_POOL_CLIENT_ID: '',
  });
  const { server }: { server: Server } = await tsImport(
    '../../scripts/local-server.ts',
    import.meta.url,
  );
  if (!server.listening) await once(server, 'listening');
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  try {
    const webRequire = createRequire(new URL('../../apps/web/package.json', import.meta.url));
    const { createServer } = await import(pathToFileURL(webRequire.resolve('vite')).href);
    const web = await createServer({
      root: 'apps/web',
      server: { port: 5187, strictPort: true, host: '127.0.0.1' },
      logLevel: 'error',
    });
    await web.listen();
    return async () => {
      close();
      await web.close();
    };
  } catch (e) {
    close();
    throw e;
  }
}
