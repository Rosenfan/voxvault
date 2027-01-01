import { EngineId, IAsrEngine } from './types';
import { TinyAsrWasmEngine } from './tinyasr/tinyasrAdapter';
import { ExternalHighAccuracyEngine } from './external/externalAdapter';

class AsrEngineRegistry {
  private engines = new Map<EngineId, IAsrEngine>();

  constructor() {
    this.register(new TinyAsrWasmEngine());
    this.register(new ExternalHighAccuracyEngine());
  }

  register(engine: IAsrEngine): void {
    this.engines.set(engine.id, engine);
  }

  get(id: EngineId): IAsrEngine {
    const engine = this.engines.get(id);
    if (!engine) {
      throw new Error(`未找到已注册的推理引擎: ${id}`);
    }
    return engine;
  }

  list(): IAsrEngine[] {
    return Array.from(this.engines.values());
  }
}

export const engineRegistry = new AsrEngineRegistry();
