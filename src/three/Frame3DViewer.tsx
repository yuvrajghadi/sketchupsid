import { Component, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, ContactShadows } from '@react-three/drei';
import * as THREE from 'three';
import type { Artwork } from '../types/artwork';
import type {
  FrameMolding,
  GlazingOptionId,
  MatboardColorId,
  MatboardWidthInches,
} from '../types/framing';
import { getMatboardColor } from '../utils/pricing';

interface Frame3DViewerProps {
  artwork: Artwork;
  artWidthInches: number;
  artHeightInches: number;
  frame: FrameMolding | null;
  matboardWidth: MatboardWidthInches;
  matboardColor: MatboardColorId;
  glazingId: GlazingOptionId;
  className?: string;
}

type TextureLoadStatus = 'loading' | 'loaded' | 'error';

function createNeutralCanvasTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#EAE5DC';
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

class WebGLErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-col items-center justify-center p-6 text-center text-sm text-[#77716A]">
          <p className="font-editorial text-lg text-[#18181B]">3D WebGL Preview Unavailable</p>
          <p className="mt-2 max-w-md text-xs">
            Your browser or graphics driver does not support WebGL rendering. Switch to 2D Preview
            or Room Preview for instant visualization.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

function createFrameSurfaceTexture(frame: FrameMolding): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = frame.primaryColorHex;
    ctx.fillRect(0, 0, 256, 256);

    if (
      frame.grainPattern === 'wood-oak' ||
      frame.grainPattern === 'wood-walnut' ||
      frame.grainPattern === 'floater-timber'
    ) {
      ctx.strokeStyle = frame.secondaryColorHex;
      ctx.globalAlpha = 0.35;
      for (let y = 0; y < 256; y += 5) {
        ctx.lineWidth = 1 + (y % 3);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(85, y + 3, 170, y - 3, 256, y);
        ctx.stroke();
      }
    } else if (
      frame.grainPattern === 'metallic-gold' ||
      frame.grainPattern === 'ornate-carved'
    ) {
      ctx.fillStyle = frame.secondaryColorHex;
      ctx.globalAlpha = 0.22;
      for (let i = 0; i < 256; i += 8) {
        ctx.fillRect(0, i, 256, 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function FramedArtworkMesh({
  artwork,
  artWidthInches,
  artHeightInches,
  frame,
  matboardWidth,
  matboardColor,
  glazingId,
  onTextureStatusChange,
}: Frame3DViewerProps & { onTextureStatusChange: (status: TextureLoadStatus) => void }) {
  // Scale: 1 Three.js unit = 12 inches (1 foot)
  const SCALE = 1 / 12;
  const artW = artWidthInches * SCALE;
  const artH = artHeightInches * SCALE;
  const canvasDepth = Math.max(0.25, artwork.depthInches) * SCALE;

  const isFloater = Boolean(frame?.isFloater);
  const effectiveMat = frame && !isFloater ? matboardWidth * SCALE : 0;
  const floaterGap = frame && isFloater ? 0.25 * SCALE : 0;
  const borderW = frame ? frame.borderWidthInches * SCALE : 0;
  const frameDepth = frame ? Math.max(frame.depthInches * SCALE, canvasDepth + 0.025) : canvasDepth;

  const innerOpeningW = artW + 2 * effectiveMat + 2 * floaterGap;
  const innerOpeningH = artH + 2 * effectiveMat + 2 * floaterGap;
  const outerW = innerOpeningW + 2 * borderW;

  const neutralTexture = useMemo(() => createNeutralCanvasTexture(), []);
  const [artTexture, setArtTexture] = useState<THREE.Texture>(neutralTexture);

  useEffect(() => {
    setArtTexture(neutralTexture);
  }, [neutralTexture]);

  useEffect(() => {
    return () => {
      neutralTexture.dispose();
    };
  }, [neutralTexture]);

  // Load real artwork texture without ever substituting a fake synthetic painting
  useEffect(() => {
    let active = true;
    let upgradedTexture: THREE.Texture | null = null;

    if (!artwork.imageUrl) {
      onTextureStatusChange('error');
      return () => {
        active = false;
      };
    }

    onTextureStatusChange('loading');
    const isRemoteHttp = /^https?:\/\//i.test(artwork.imageUrl);
    let corsUrl = artwork.imageUrl;
    if (isRemoteHttp) {
      const sep = artwork.imageUrl.includes('?') ? '&' : '?';
      corsUrl = `${artwork.imageUrl}${sep}cors=1`;
    }

    const img = new Image();
    if (isRemoteHttp) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (!active) return;
      const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const boxAspect = artWidthInches / Math.max(1, artHeightInches);
      let tex: THREE.Texture;
      if (Math.abs(imgAspect - boxAspect) > 0.02) {
        const texW = 1024;
        const texH = Math.max(256, Math.round(texW / boxAspect));
        const offscreen = document.createElement('canvas');
        offscreen.width = texW;
        offscreen.height = texH;
        const octx = offscreen.getContext('2d');
        if (octx) {
          octx.fillStyle = '#EAE5DC';
          octx.fillRect(0, 0, texW, texH);
          let drawW = texW;
          let drawH = texH;
          let drawX = 0;
          let drawY = 0;
          if (imgAspect > boxAspect) {
            drawW = texW;
            drawH = texW / imgAspect;
            drawY = (texH - drawH) / 2;
          } else {
            drawH = texH;
            drawW = texH * imgAspect;
            drawX = (texW - drawW) / 2;
          }
          octx.drawImage(img, drawX, drawY, drawW, drawH);
          tex = new THREE.CanvasTexture(offscreen);
        } else {
          tex = new THREE.Texture(img);
        }
      } else {
        tex = new THREE.Texture(img);
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      upgradedTexture = tex;
      setArtTexture(tex);
      onTextureStatusChange('loaded');
    };
    img.onerror = () => {
      if (!active) return;
      setArtTexture(neutralTexture);
      onTextureStatusChange('error');
    };
    img.src = corsUrl;

    return () => {
      active = false;
      if (upgradedTexture) {
        upgradedTexture.dispose();
      }
    };
  }, [artwork.imageUrl, artWidthInches, artHeightInches, neutralTexture, onTextureStatusChange]);

  // Procedural frame finish texture with proper disposal
  const frameTexture = useMemo(() => {
    if (!frame) return null;
    return createFrameSurfaceTexture(frame);
  }, [frame]);

  useEffect(() => {
    return () => {
      frameTexture?.dispose();
    };
  }, [frameTexture]);

  const isMetallic =
    frame?.grainPattern === 'metallic-gold' || frame?.grainPattern === 'ornate-carved';
  const matCfg = getMatboardColor(matboardColor);

  // Stretcher bar thickness behind canvas
  const stretcherW = 0.12;
  const backZ = -frameDepth / 2;
  const artZ = isFloater ? backZ + canvasDepth / 2 + 0.015 : frame ? frameDepth * 0.12 : 0;

  return (
    <group>
      {/* Artwork Canvas / Paper Block */}
      <mesh position={[0, 0, artZ]} castShadow receiveShadow>
        <boxGeometry args={[artW, artH, canvasDepth]} />
        <meshStandardMaterial
          attach="material-0"
          color={artwork.isStretchedCanvas ? '#EAE5DB' : '#F8F5EE'}
          roughness={0.85}
        />
        <meshStandardMaterial
          attach="material-1"
          color={artwork.isStretchedCanvas ? '#EAE5DB' : '#F8F5EE'}
          roughness={0.85}
        />
        <meshStandardMaterial
          attach="material-2"
          color={artwork.isStretchedCanvas ? '#EAE5DB' : '#F8F5EE'}
          roughness={0.85}
        />
        <meshStandardMaterial
          attach="material-3"
          color={artwork.isStretchedCanvas ? '#EAE5DB' : '#F8F5EE'}
          roughness={0.85}
        />
        <meshStandardMaterial
          key={artTexture.uuid}
          attach="material-4"
          map={artTexture}
          color="#FFFFFF"
          roughness={artwork.medium === 'Oil on Canvas' ? 0.42 : 0.72}
          metalness={0.02}
        />
        <meshStandardMaterial attach="material-5" color="#D6CFC2" roughness={0.9} />
      </mesh>

      {/* Wooden Stretcher Bars visible from rear / angled side inspection */}
      {artwork.isStretchedCanvas && (
        <group position={[0, 0, artZ - canvasDepth / 2 - 0.008]}>
          {/* Top & Bottom stretcher rails */}
          <mesh position={[0, artH / 2 - stretcherW / 2, 0]}>
            <boxGeometry args={[artW - 0.02, stretcherW, 0.02]} />
            <meshStandardMaterial color="#C8AC82" roughness={0.8} />
          </mesh>
          <mesh position={[0, -artH / 2 + stretcherW / 2, 0]}>
            <boxGeometry args={[artW - 0.02, stretcherW, 0.02]} />
            <meshStandardMaterial color="#C8AC82" roughness={0.8} />
          </mesh>
          {/* Left & Right stretcher rails */}
          <mesh position={[-artW / 2 + stretcherW / 2, 0, 0]}>
            <boxGeometry args={[stretcherW, artH - 0.02, 0.02]} />
            <meshStandardMaterial color="#C8AC82" roughness={0.8} />
          </mesh>
          <mesh position={[artW / 2 - stretcherW / 2, 0, 0]}>
            <boxGeometry args={[stretcherW, artH - 0.02, 0.02]} />
            <meshStandardMaterial color="#C8AC82" roughness={0.8} />
          </mesh>
          {/* Center cross brace for larger canvases */}
          {Math.max(artWidthInches, artHeightInches) >= 24 && (
            <mesh>
              <boxGeometry args={[0.08, artH - stretcherW * 2, 0.018]} />
              <meshStandardMaterial color="#BFA278" roughness={0.85} />
            </mesh>
          )}
        </group>
      )}

      {/* Matboard Surround (non-floater frames only) */}
      {frame && !isFloater && effectiveMat > 0 && (
        <group position={[0, 0, artZ + canvasDepth / 2 + 0.006]}>
          {/* Top Mat */}
          <mesh position={[0, artH / 2 + effectiveMat / 2, 0]} receiveShadow>
            <boxGeometry args={[innerOpeningW, effectiveMat, 0.012]} />
            <meshStandardMaterial color={matCfg.hex} roughness={0.92} />
          </mesh>
          {/* Bottom Mat */}
          <mesh position={[0, -artH / 2 - effectiveMat / 2, 0]} receiveShadow>
            <boxGeometry args={[innerOpeningW, effectiveMat, 0.012]} />
            <meshStandardMaterial color={matCfg.hex} roughness={0.92} />
          </mesh>
          {/* Left Mat */}
          <mesh position={[-artW / 2 - effectiveMat / 2, 0, 0]} receiveShadow>
            <boxGeometry args={[effectiveMat, artH, 0.012]} />
            <meshStandardMaterial color={matCfg.hex} roughness={0.92} />
          </mesh>
          {/* Right Mat */}
          <mesh position={[artW / 2 + effectiveMat / 2, 0, 0]} receiveShadow>
            <boxGeometry args={[effectiveMat, artH, 0.012]} />
            <meshStandardMaterial color={matCfg.hex} roughness={0.92} />
          </mesh>
        </group>
      )}

      {/* Floater Recessed Backing Plate (creates deep dark shadow channel) */}
      {frame && isFloater && (
        <mesh position={[0, 0, backZ + 0.01]} receiveShadow>
          <boxGeometry args={[innerOpeningW + borderW, innerOpeningH + borderW, 0.02]} />
          <meshStandardMaterial color="#111114" roughness={0.9} />
        </mesh>
      )}

      {/* 4 Physical Frame Moulding Rails */}
      {frame && (
        <group position={[0, 0, 0]}>
          {/* Top Rail */}
          <mesh position={[0, innerOpeningH / 2 + borderW / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[outerW, borderW, frameDepth]} />
            <meshStandardMaterial
              map={frameTexture}
              color={frame.primaryColorHex}
              roughness={isMetallic ? 0.34 : 0.62}
              metalness={isMetallic ? 0.72 : 0.06}
            />
          </mesh>
          {/* Bottom Rail */}
          <mesh position={[0, -innerOpeningH / 2 - borderW / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[outerW, borderW, frameDepth]} />
            <meshStandardMaterial
              map={frameTexture}
              color={frame.primaryColorHex}
              roughness={isMetallic ? 0.34 : 0.62}
              metalness={isMetallic ? 0.72 : 0.06}
            />
          </mesh>
          {/* Left Rail */}
          <mesh position={[-innerOpeningW / 2 - borderW / 2, 0, 0]} castShadow receiveShadow>
            <boxGeometry args={[borderW, innerOpeningH, frameDepth]} />
            <meshStandardMaterial
              map={frameTexture}
              color={frame.primaryColorHex}
              roughness={isMetallic ? 0.34 : 0.62}
              metalness={isMetallic ? 0.72 : 0.06}
            />
          </mesh>
          {/* Right Rail */}
          <mesh position={[innerOpeningW / 2 + borderW / 2, 0, 0]} castShadow receiveShadow>
            <boxGeometry args={[borderW, innerOpeningH, frameDepth]} />
            <meshStandardMaterial
              map={frameTexture}
              color={frame.primaryColorHex}
              roughness={isMetallic ? 0.34 : 0.62}
              metalness={isMetallic ? 0.72 : 0.06}
            />
          </mesh>
        </group>
      )}

      {/* Optional Glazing Pane */}
      {frame && glazingId !== 'none' && (
        <mesh position={[0, 0, frameDepth / 2 - 0.015]}>
          <planeGeometry args={[innerOpeningW, innerOpeningH]} />
          <meshPhysicalMaterial
            transparent
            opacity={glazingId === 'clear-acrylic' ? 0.14 : 0.06}
            roughness={0.08}
            metalness={0.05}
            reflectivity={glazingId === 'clear-acrylic' ? 0.7 : 0.2}
          />
        </mesh>
      )}
    </group>
  );
}

export function Frame3DViewer(props: Frame3DViewerProps) {
  const maxInches = Math.max(props.artWidthInches, props.artHeightInches);
  const cameraDistance = Math.max(2.6, (maxInches / 12) * 1.45);
  const [textureStatus, setTextureStatus] = useState<TextureLoadStatus>(
    props.artwork.imageUrl ? 'loading' : 'error'
  );

  return (
    <div
      className={`relative w-full overflow-hidden border border-[#E7E3DC] bg-[#EFECE5] ${
        props.className || 'h-[220px] sm:h-[320px] lg:h-[540px]'
      }`}
    >
      <WebGLErrorBoundary>
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [0.5, 0.2, cameraDistance], fov: 38 }}
        >
          <color attach="background" args={['#EFECE5']} />
          <ambientLight intensity={0.75} />
          <directionalLight
            position={[3.5, 4.5, 4]}
            intensity={1.35}
            castShadow
            shadow-mapSize={[1024, 1024]}
          />
          <directionalLight position={[-3, -1, 2.5]} intensity={0.4} />
          <pointLight position={[0, 2, -2.5]} intensity={0.35} />

          <FramedArtworkMesh {...props} onTextureStatusChange={setTextureStatus} />

          <ContactShadows
            position={[0, -(props.artHeightInches / 24) - 0.45, 0]}
            opacity={0.32}
            scale={6}
            blur={2.4}
            far={3}
          />

          <OrbitControls
            enablePan={false}
            minDistance={cameraDistance * 0.6}
            maxDistance={cameraDistance * 1.75}
            minPolarAngle={Math.PI * 0.2}
            maxPolarAngle={Math.PI * 0.8}
            touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE }}
          />
        </Canvas>
      </WebGLErrorBoundary>

      {textureStatus !== 'loaded' && (
        <div
          role="status"
          className="pointer-events-none absolute top-3 left-3 border border-[#E7E3DC] bg-[#FAF9F6]/92 px-3 py-1.5 font-mono text-[10px] tracking-[0.14em] text-[#77716A] uppercase"
        >
          {textureStatus === 'error'
            ? '3D artwork texture unavailable — use 2D Studio preview'
            : 'Loading artwork preview...'}
        </div>
      )}

      <div className="pointer-events-none absolute bottom-3 left-3 border border-[#E7E3DC] bg-[#FAF9F6]/90 px-3 py-1.5 text-[11px] text-[#77716A]">
        <span className="hidden sm:inline">
          Drag 360° to inspect frame depth &amp; stretcher · Scroll to zoom
        </span>
        <span className="sm:hidden">Drag 360° to inspect depth · Pinch to zoom</span>
      </div>
    </div>
  );
}
