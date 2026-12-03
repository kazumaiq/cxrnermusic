"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * Interactive Fullscreen 3D Cosmic Starfield + Gentle Winter Snowfall.
 * Replaces the noisy morphing sphere with a clean, deep cyber-dark atmosphere
 * and subtle New Year / Winter frost particles.
 */
export default function Starfield() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const isMobile =
      typeof window !== "undefined" &&
      (window.innerWidth < 768 ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

    let width = window.innerWidth;
    let height = window.innerHeight;

    const scene = new THREE.Scene();
    const fov = isMobile ? 58 : 45;
    const camera = new THREE.PerspectiveCamera(
      fov,
      width / Math.max(height, 1),
      0.5,
      12000
    );
    camera.position.set(0, 0, 0);

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: false,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.setClearColor(0x030308, 1.0);
    const dpr = isMobile ? 1.1 : Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);

    const createSoftParticleTexture = () => {
      const texCanvas = document.createElement("canvas");
      texCanvas.width = 32;
      texCanvas.height = 32;
      const ctx = texCanvas.getContext("2d");
      if (!ctx) return null;

      const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, "rgba(255, 255, 255, 1)");
      grad.addColorStop(0.3, "rgba(255, 255, 255, 0.92)");
      grad.addColorStop(0.68, "rgba(224, 242, 254, 0.32)");
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");

      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 32, 32);

      const texture = new THREE.CanvasTexture(texCanvas);
      texture.needsUpdate = true;
      return texture;
    };

    const particleTexture = createSoftParticleTexture();

    // 4-Layer Cosmic Starfield
    interface LayerConfig {
      count: number;
      boxX: number;
      boxY: number;
      boxZ: number;
      size: number;
      opacity: number;
      colorGenerator: () => [number, number, number];
      rotSpeed: number;
    }

    const frostCyan = new THREE.Color("#BAE6FD");
    const softViolet = new THREE.Color("#A855F7");
    const winterAmber = new THREE.Color("#FDE68A");

    const layerConfigs: LayerConfig[] = [
      {
        count: isMobile ? 160 : 950,
        boxX: 4500,
        boxY: 3000,
        boxZ: 8500,
        size: 1.6,
        opacity: 0.55,
        colorGenerator: () => {
          const b = 0.35 + Math.random() * 0.4;
          return [b, b, Math.min(1, b + 0.06)];
        },
        rotSpeed: 0.0018,
      },
      {
        count: isMobile ? 90 : 520,
        boxX: 3000,
        boxY: 2000,
        boxZ: 8000,
        size: 2.4,
        opacity: 0.7,
        colorGenerator: () => {
          const r = Math.random();
          if (r < 0.05) return [frostCyan.r, frostCyan.g, frostCyan.b];
          if (r < 0.09) return [softViolet.r, softViolet.g, softViolet.b];
          const w = 0.85 + Math.random() * 0.15;
          return [w, w, 1.0];
        },
        rotSpeed: 0.004,
      },
      {
        count: isMobile ? 35 : 160,
        boxX: 1600,
        boxY: 1200,
        boxZ: 7500,
        size: 3.6,
        opacity: 0.8,
        colorGenerator: () => {
          const r = Math.random();
          if (r < 0.06) return [frostCyan.r, frostCyan.g, frostCyan.b];
          if (r < 0.11) return [softViolet.r, softViolet.g, softViolet.b];
          if (r < 0.14) return [winterAmber.r, winterAmber.g, winterAmber.b]; // subtle warm festive spark
          return [1, 1, 1];
        },
        rotSpeed: 0.0065,
      },
      {
        count: isMobile ? 12 : 40,
        boxX: 750,
        boxY: 600,
        boxZ: 6500,
        size: 5.0,
        opacity: 0.85,
        colorGenerator: () => {
          const r = Math.random();
          if (r < 0.12) return [frostCyan.r, frostCyan.g, frostCyan.b];
          if (r < 0.2) return [winterAmber.r, winterAmber.g, winterAmber.b];
          return [1, 1, 1];
        },
        rotSpeed: 0.011,
      },
    ];

    const starMeshes: {
      points: THREE.Points;
      geometry: THREE.BufferGeometry;
      material: THREE.PointsMaterial;
      rotSpeed: number;
    }[] = [];

    layerConfigs.forEach((cfg) => {
      const positions = new Float32Array(cfg.count * 3);
      const colors = new Float32Array(cfg.count * 3);

      for (let i = 0; i < cfg.count; i++) {
        positions[i * 3] = (Math.random() - 0.5) * cfg.boxX;
        positions[i * 3 + 1] = (Math.random() - 0.5) * cfg.boxY;
        positions[i * 3 + 2] = -Math.random() * cfg.boxZ + 150;

        const [r, g, b] = cfg.colorGenerator();
        colors[i * 3] = r;
        colors[i * 3 + 1] = g;
        colors[i * 3 + 2] = b;
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

      const material = new THREE.PointsMaterial({
        size: cfg.size,
        vertexColors: true,
        sizeAttenuation: false,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        map: particleTexture || undefined,
      });

      const points = new THREE.Points(geometry, material);
      scene.add(points);

      starMeshes.push({
        points,
        geometry,
        material,
        rotSpeed: cfg.rotSpeed,
      });
    });

    // Gentle Winter Snowfall Overlay Layer (fixed in camera space so snow drifts smoothly on every scroll depth)
    let snowEnabled = true;
    try {
      snowEnabled = window.localStorage.getItem("cxrner_snow_enabled") !== "0";
    } catch {}

    const snowCount = prefersReducedMotion ? 0 : isMobile ? 28 : 68;
    let snowPoints: THREE.Points | null = null;
    let snowGeom: THREE.BufferGeometry | null = null;
    let snowMat: THREE.PointsMaterial | null = null;
    const snowSpeeds = new Float32Array(snowCount);
    const snowPhases = new Float32Array(snowCount);

    if (snowCount > 0) {
      const snowPos = new Float32Array(snowCount * 3);
      const snowCol = new Float32Array(snowCount * 3);
      for (let i = 0; i < snowCount; i++) {
        snowPos[i * 3] = (Math.random() - 0.5) * 420;
        snowPos[i * 3 + 1] = (Math.random() - 0.5) * 260;
        snowPos[i * 3 + 2] = -80 - Math.random() * 220;

        snowSpeeds[i] = 10 + Math.random() * 18;
        snowPhases[i] = Math.random() * Math.PI * 2;

        const isIceTint = Math.random() < 0.35;
        snowCol[i * 3] = isIceTint ? 0.85 : 1.0;
        snowCol[i * 3 + 1] = isIceTint ? 0.95 : 1.0;
        snowCol[i * 3 + 2] = 1.0;
      }

      snowGeom = new THREE.BufferGeometry();
      snowGeom.setAttribute("position", new THREE.BufferAttribute(snowPos, 3));
      snowGeom.setAttribute("color", new THREE.BufferAttribute(snowCol, 3));

      snowMat = new THREE.PointsMaterial({
        size: isMobile ? 4.2 : 5.2,
        vertexColors: true,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        map: particleTexture || undefined,
      });

      snowPoints = new THREE.Points(snowGeom, snowMat);
      snowPoints.visible = snowEnabled;
      scene.add(snowPoints);
    }

    const onSnowToggle = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") {
        snowEnabled = detail;
      } else {
        try {
          snowEnabled = window.localStorage.getItem("cxrner_snow_enabled") !== "0";
        } catch {
          snowEnabled = !snowEnabled;
        }
      }
      if (snowPoints) {
        snowPoints.visible = snowEnabled;
      }
    };
    window.addEventListener("cxrner:snow-toggle", onSnowToggle);

    // Camera Rig, Mouse Parallax & Scroll Z-Travel
    let pointerX = 0;
    let pointerY = 0;
    let targetCameraX = 0;
    let targetCameraY = 0;
    let targetCameraZ = 0;
    let targetTiltX = 0;
    let targetTiltY = 0;

    const onPointerMove = (e: MouseEvent) => {
      pointerX = (e.clientX / window.innerWidth) * 2 - 1;
      pointerY = (e.clientY / window.innerHeight) * 2 - 1;

      targetCameraX = pointerX * 65;
      targetCameraY = -pointerY * 45;

      targetTiltY = -pointerX * 0.02;
      targetTiltX = pointerY * 0.015;
    };

    if (!isMobile && !prefersReducedMotion) {
      window.addEventListener("mousemove", onPointerMove, { passive: true });
    }

    const updateScrollProgress = () => {
      const scrollY = window.scrollY || window.pageYOffset || 0;
      const maxScroll = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        1
      );
      const progress = Math.min(Math.max(scrollY / maxScroll, 0), 1);
      const sCurve = (1 - Math.cos(progress * Math.PI)) / 2;
      targetCameraZ = -sCurve * 4800;
    };

    updateScrollProgress();
    window.addEventListener("scroll", updateScrollProgress, { passive: true });

    const onResize = () => {
      if (!canvas || !renderer) return;
      width = window.innerWidth;
      height = window.innerHeight;
      camera.aspect = width / Math.max(height, 1);
      camera.fov = isMobile ? 58 : 45;
      camera.updateProjectionMatrix();

      const newDpr = isMobile ? 1.1 : Math.min(window.devicePixelRatio || 1, 1.5);
      renderer.setPixelRatio(newDpr);
      renderer.setSize(width, height);
      updateScrollProgress();
    };

    window.addEventListener("resize", onResize, { passive: true });

    let animationFrameId = 0;
    let lastTime = performance.now();
    let isRendering = true;

    const render = (time: number) => {
      if (!isRendering) return;
      animationFrameId = requestAnimationFrame(render);

      const delta = Math.min((time - lastTime) / 1000, 0.1);
      lastTime = time;
      const timeSec = time * 0.001;

      if (!prefersReducedMotion) {
        for (let i = 0; i < starMeshes.length; i++) {
          starMeshes[i].points.rotation.y = timeSec * starMeshes[i].rotSpeed;
        }
      }

      const lerpSpeed = Math.min(delta * 3.0, 0.25);

      if (!isMobile && !prefersReducedMotion) {
        camera.position.x += (targetCameraX - camera.position.x) * lerpSpeed;
        camera.position.y += (targetCameraY - camera.position.y) * lerpSpeed;
        camera.rotation.y += (targetTiltY - camera.rotation.y) * lerpSpeed;
        camera.rotation.x += (targetTiltX - camera.rotation.x) * lerpSpeed;
      }

      camera.position.z += (targetCameraZ - camera.position.z) * lerpSpeed;

      // Update snowfall so it tracks camera Z and drifts gracefully downwards
      if (snowPoints && snowGeom && snowEnabled) {
        snowPoints.position.set(camera.position.x, camera.position.y, camera.position.z);
        const posAttr = snowGeom.getAttribute("position") as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        for (let i = 0; i < snowCount; i++) {
          arr[i * 3 + 1] -= snowSpeeds[i] * delta;
          arr[i * 3] += Math.sin(timeSec * 0.7 + snowPhases[i]) * 7.5 * delta;
          if (arr[i * 3 + 1] < -135) {
            arr[i * 3 + 1] = 135;
            arr[i * 3] = (Math.random() - 0.5) * 420;
          }
        }
        posAttr.needsUpdate = true;
      }

      if (renderer) {
        renderer.render(scene, camera);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        isRendering = false;
        if (animationFrameId) {
          cancelAnimationFrame(animationFrameId);
          animationFrameId = 0;
        }
      } else {
        isRendering = true;
        lastTime = performance.now();
        if (!animationFrameId) {
          animationFrameId = requestAnimationFrame(render);
        }
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    animationFrameId = requestAnimationFrame(render);

    return () => {
      isRendering = false;
      if (animationFrameId) cancelAnimationFrame(animationFrameId);

      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("cxrner:snow-toggle", onSnowToggle);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", updateScrollProgress);
      if (!isMobile && !prefersReducedMotion) {
        window.removeEventListener("mousemove", onPointerMove);
      }

      starMeshes.forEach((item) => {
        scene.remove(item.points);
        item.geometry.dispose();
        item.material.dispose();
      });

      if (snowPoints) scene.remove(snowPoints);
      if (snowGeom) snowGeom.dispose();
      if (snowMat) snowMat.dispose();
      if (particleTexture) particleTexture.dispose();

      if (renderer) {
        renderer.dispose();
        renderer.forceContextLoss();
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 pointer-events-none select-none w-full h-full block"
      aria-hidden="true"
    />
  );
}
