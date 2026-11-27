// Картинки вещей для карточек. Мебель, обои и пол - теми же моделями и под
// тем же углом, что в редакторе комнаты; одежда - на манекене, как в лавке
// Светливки, и в кадре только та часть фигурки, где эта вещь.

import * as THREE from 'three';
import { makeThumbnails } from './shared/thumbs.js';
import { buildModel } from './shared/models.js';
import { VIEW_DIRECTION } from './shared/room.js';
import { buildMannequin, FACING, isLong } from './shared/figure.js';

export function furniturePictures(types, size = 160) {
  return makeThumbnails(types, buildModel, size);
}

// Какую часть фигурки показать: [низ, верх, полуширина], от пола.
// longTop - длинный верх (платье, кимоно, мантия), почти до пола.
// Те же рамки - OUTFIT_FRAMES в room_pages/js/view.js
const FRAMES = {
  headwear: [0.97, 2.37, 0.48], hair: [0.97, 2.22, 0.48], hair_color: [0.97, 2.17, 0.48],
  head_extra: [1.07, 2.52, 0.55], ears: [1.07, 2.32, 0.5],
  eyes: [1.07, 1.82, 0.42], nose: [1.07, 1.82, 0.42], eye_color: [1.07, 1.82, 0.42],
  skin: [0.72, 1.92, 0.5], top: [0.57, 1.32, 0.5], longTop: [0.02, 1.37, 0.55], bottom: [0.07, 0.87, 0.42], shoes: [-0.08, 0.42, 0.42],
  wings: [0.47, 1.87, 0.95], tail: [0.27, 1.37, 0.75],
};

export class OutfitPainter {
  constructor(wardrobe, size = 160) {
    this.wardrobe = wardrobe;
    this.size = size;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xfff1dc, 0x39405a, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 2.1);
    sun.position.set(6, 10, 4);
    this.scene.add(sun);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  }

  paint(item) {
    const model = buildMannequin(this.wardrobe, item.id);
    // Хвост виден со спины - вполоборота сзади
    model.rotation.y = item.slot === 'tail' ? FACING.up + 0.6 : FACING.down;
    const [y0, y1, r] = (isLong(item) ? FRAMES.longTop : FRAMES[item.slot]) || [0, 2.5, 0.6];
    const center = new THREE.Vector3(0, (y0 + y1) / 2, 0);
    const camera = this.camera;
    camera.position.copy(center).addScaledVector(VIEW_DIRECTION, 20);
    camera.lookAt(center);
    camera.updateMatrixWorld();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const dx of [-r, r]) for (const dz of [-r, r]) for (const y of [y0, y1]) {
      const v = new THREE.Vector3(dx, y, dz).applyMatrix4(camera.matrixWorldInverse);
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    // Квадратный кадр вокруг рамки
    const half = Math.max(maxX - minX, maxY - minY) / 2 * 1.04;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    Object.assign(camera, { left: cx - half, right: cx + half, top: cy + half, bottom: cy - half });
    camera.updateProjectionMatrix();
    this.scene.add(model);
    this.renderer.render(this.scene, camera);
    this.scene.remove(model);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
