/// <reference types="electron-vite/node" />
/// <reference types="vite/client" />
import type { Api } from '../preload/index'
declare global { interface Window { deck: Api } }
