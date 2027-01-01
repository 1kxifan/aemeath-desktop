export interface SpriteSpec {
  form: "full" | "mini";
  label: string;
  frameMs: number;
  width: number;
  height: number;
  frames: string[];
}

export interface AssetManifest {
  version: string;
  canvas: { width: number; height: number };
  sprites: Record<string, SpriteSpec>;
  sfx: Record<string, string>;
}

export interface LoadedSpriteSet {
  name: string;
  spec: SpriteSpec;
  images: HTMLImageElement[];
}

export interface AssetBank {
  manifest: AssetManifest;
  sprites: Map<string, LoadedSpriteSet>;
  orderedNames: string[];
  loadedFrames: number;
  failedFrames: number;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

export async function loadAllAssets(): Promise<AssetBank> {
  const resp = await fetch("/assets/manifest.json", { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`Failed to load manifest.json: HTTP ${resp.status}`);
  }
  const manifest = (await resp.json()) as AssetManifest;

  const sprites = new Map<string, LoadedSpriteSet>();
  const orderedNames = Object.keys(manifest.sprites);
  let loadedFrames = 0;
  let failedFrames = 0;

  await Promise.all(
    orderedNames.map(async (name) => {
      const spec = manifest.sprites[name];
      const imgs: HTMLImageElement[] = [];
      for (const relUrl of spec.frames) {
        try {
          const img = await loadImage(`/${relUrl}`);
          imgs.push(img);
          loadedFrames += 1;
        } catch (err) {
          failedFrames += 1;
          console.error(err);
        }
      }
      sprites.set(name, { name, spec, images: imgs });
    })
  );

  return {
    manifest,
    sprites,
    orderedNames,
    loadedFrames,
    failedFrames,
  };
}
