// ==========================================
// main.js : 씬 초기화, 개별 음원 인스펙터, 경계 조건 물리 루프, 실시간 수식 대입 HUD
// ==========================================
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b14);

const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 100);
camera.position.set(8.5, 6.5, 9.5);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const orbit = new THREE.OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 1.5, 0);
orbit.enableDamping = true;

const transformControls = new THREE.TransformControls(camera, renderer.domElement);
transformControls.setSize(0.85);
// TransformControls 기본 단축키(W/E/R 모드 전환 등)가 WASDQE 카메라 이동을 가로채지 않도록 차단
transformControls.addEventListener('mouseDown', () => {
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
});
scene.add(transformControls);
transformControls.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value;
});

scene.add(new THREE.AmbientLight(0xffffff, 0.8));
const dirLight = new THREE.DirectionalLight(0xffffff, 0.7);
dirLight.position.set(6, 12, 8);
scene.add(dirLight);

const roomMgr = new RoomManager(scene);

const state = {
  speed: 1.0,
  damping: 1.0,
  time: 0,
  viewMode: 'pressure' // 'pressure' | 'interference' | 'wavelength' | 'interfPattern'(보강·상쇄 간섭 무늬)
};

// ==========================================
// 3D 보강·상쇄 간섭 무늬 전용 레이어 (순간 밀·소 부호 배제, 결과 진폭 기반)
// ==========================================
const interfField3D = (() => {
  const mat = new THREE.PointsMaterial({
    size: 0.14,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const geo = new THREE.BufferGeometry();
  const points = new THREE.Points(geo, mat);
  points.visible = false;
  scene.add(points);

  let posArr = new Float32Array(0);
  let colArr = new Float32Array(0);
  const ptTmp = new THREE.Vector3();

  function ensureBuffers(count) {
    if (posArr.length !== count * 3) {
      posArr = new Float32Array(count * 3);
      colArr = new Float32Array(count * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    }
  }

  function update(enabled, dampingRatio, speakers, roomCorners, wallDefs) {
    if (!enabled || !speakers || speakers.length === 0 || !roomCorners || roomCorners.length < 8) {
      points.visible = false;
      return;
    }

    const planes = waveField3D.points ? (() => {
      const refPt = new THREE.Vector3();
      for (let s = 0; s < speakers.length; s++) refPt.add(speakers[s].position);
      refPt.multiplyScalar(1 / speakers.length);
      const out = [];
      for (let w = 0; w < wallDefs.length; w++) {
        const wDef = wallDefs[w];
        const p0 = roomCorners[wDef.idx[0]];
        const n = new THREE.Vector3()
          .subVectors(roomCorners[wDef.idx[1]], p0)
          .cross(new THREE.Vector3().subVectors(roomCorners[wDef.idx[2]], p0));
        if (n.lengthSq() === 0) continue;
        n.normalize();
        if (n.dot(new THREE.Vector3().subVectors(refPt, p0)) < 0) n.negate();
        out.push({ point: p0, normal: n, ref: wDef.ref || 0, abs: wDef.abs || 0 });
      }
      return out;
    })() : [];

    const sources = [];
    for (let s = 0; s < speakers.length; s++) {
      const spk = speakers[s];
      const freq = spk.userData.freq;
      const phaseRad = ((spk.userData.phase || 0) * Math.PI) / 180;
      const amp = spk.userData.amp;
      sources.push({ x: spk.position.x, y: spk.position.y, z: spk.position.z, freq, phaseRad, amp, gain: 1 });

      for (let p = 0; p < planes.length; p++) {
        const pl = planes[p];
        if (pl.ref === 0) continue;
        const signedDist = new THREE.Vector3().subVectors(spk.position, pl.point).dot(pl.normal);
        if (signedDist <= 0) continue;
        const mir = spk.position.clone().addScaledVector(pl.normal, -2 * signedDist);
        const trans = Math.max(0, 1 - pl.ref - pl.abs);
        sources.push({
          x: mir.x, y: mir.y, z: mir.z,
          freq, phaseRad: phaseRad + Math.PI, amp,
          gain: pl.ref * Math.max(0, 1 - pl.abs) * (1 - trans)
        });
      }
    }

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < 8; i++) {
      const c = roomCorners[i];
      if (c.x < minX) minX = c.x; if (c.y < minY) minY = c.y; if (c.z < minZ) minZ = c.z;
      if (c.x > maxX) maxX = c.x; if (c.y > maxY) maxY = c.y; if (c.z > maxZ) maxZ = c.z;
    }

    const spanMax = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    const stepSize = Math.max(0.08, Math.min(PhysicsEngine.GRID_SPACING * 0.5, spanMax / 18));
    const nx = Math.max(2, Math.floor((maxX - minX) / stepSize) + 1);
    const ny = Math.max(2, Math.floor((maxY - minY) / stepSize) + 1);
    const nz = Math.max(2, Math.floor((maxZ - minZ) / stepSize) + 1);

    const inside = [];
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + (ix / Math.max(1, nx - 1)) * (maxX - minX);
      for (let iy = 0; iy < ny; iy++) {
        const y = minY + (iy / Math.max(1, ny - 1)) * (maxY - minY);
        for (let iz = 0; iz < nz; iz++) {
          const z = minZ + (iz / Math.max(1, nz - 1)) * (maxZ - minZ);
          ptTmp.set(x, y, z);
          let ok = true;
          for (let p = 0; p < planes.length; p++) {
            if (ptTmp.clone().sub(planes[p].point).dot(planes[p].normal) < -stepSize * 0.5) {
              ok = false; break;
            }
          }
          if (ok) inside.push(x, y, z);
        }
      }
    }

    const count = inside.length / 3;
    ensureBuffers(count);
    const gamma = Math.max(0, dampingRatio);

    for (let i = 0; i < count; i++) {
      const x = inside[i * 3], y = inside[i * 3 + 1], z = inside[i * 3 + 2];
      let re = 0, im = 0, sumAmp = 0;

      for (let s = 0; s < sources.length; s++) {
        const src = sources[s];
        const r = Math.hypot(x - src.x, y - src.y, z - src.z);
        const k = (2 * Math.PI * src.freq) / PhysicsEngine.SPEED_OF_SOUND;
        const mag = src.amp * src.gain * (PhysicsEngine.GRID_SPACING / Math.max(PhysicsEngine.GRID_SPACING, r)) * Math.exp(-gamma * r * 0.08);
        const theta = k * r + src.phaseRad;
        re += mag * Math.cos(theta);
        im += mag * Math.sin(theta);
        sumAmp += mag;
      }

      // 결과 진폭 비율: 1 이상이면 보강 쪽, 0에 가까우면 상쇄 쪽
      const ratio = sumAmp > 0 ? Math.min(1.5, Math.hypot(re, im) / sumAmp) : 0;
      const t = Math.min(1, ratio / 1.25);

      posArr[i * 3] = x; posArr[i * 3 + 1] = y; posArr[i * 3 + 2] = z;
      colArr[i * 3] = (0.12 + 0.88 * t) * (0.25 + 0.75 * t);
      colArr[i * 3 + 1] = (0.35 + 0.45 * t) * (0.25 + 0.75 * t);
      colArr[i * 3 + 2] = (0.85 - 0.55 * t) * (0.25 + 0.75 * t);
    }

    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    mat.size = Math.max(0.06, stepSize * 0.9);
    points.visible = count > 0;
  }

  return { update, points };
})();

// ==========================================
// 3D 파장·간섭 필드 시각화 레이어 (벽면 안쪽 공간 샘플링 + 1차 역위상 반사 + 보강·상쇄 진하기 연동)
// ==========================================
const waveField3D = (() => {
  const mat = new THREE.PointsMaterial({
    size: 0.14,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const geo = new THREE.BufferGeometry();
  const points = new THREE.Points(geo, mat);
  points.visible = false;
  scene.add(points);

  let posArr = new Float32Array(0);
  let colArr = new Float32Array(0);

  const edge1Tmp = new THREE.Vector3();
  const edge2Tmp = new THREE.Vector3();
  const normalTmp = new THREE.Vector3();
  const toRefTmp = new THREE.Vector3();
  const toSpkTmp = new THREE.Vector3();
  const ptTmp = new THREE.Vector3();

  function getWallPlanes(roomCorners, wallDefs, speakers) {
    const planes = [];
    if (!roomCorners || roomCorners.length < 8 || !wallDefs) return planes;

    const refPt = new THREE.Vector3(0, 0, 0);
    if (speakers && speakers.length > 0) {
      for (let s = 0; s < speakers.length; s++) refPt.add(speakers[s].position);
      refPt.multiplyScalar(1 / speakers.length);
    } else {
      for (let i = 0; i < 8; i++) refPt.add(roomCorners[i]);
      refPt.multiplyScalar(1 / 8);
    }

    for (let w = 0; w < wallDefs.length; w++) {
      const wDef = wallDefs[w];
      const p0 = roomCorners[wDef.idx[0]];
      const p1 = roomCorners[wDef.idx[1]];
      const p2 = roomCorners[wDef.idx[2]];
      edge1Tmp.subVectors(p1, p0);
      edge2Tmp.subVectors(p2, p0);
      normalTmp.crossVectors(edge1Tmp, edge2Tmp);
      if (normalTmp.lengthSq() === 0) continue;
      normalTmp.normalize();
      toRefTmp.subVectors(refPt, p0);
      if (normalTmp.dot(toRefTmp) < 0) normalTmp.negate();

      planes.push({
        point: p0,
        normal: normalTmp.clone(),
        ref: wDef.ref || 0,
        abs: wDef.abs || 0
      });
    }
    return planes;
  }

  function buildSources(speakers, planes) {
    const sources = [];
    if (!speakers || speakers.length === 0) return sources;

    // 1) 직진 음원
    for (let s = 0; s < speakers.length; s++) {
      const spk = speakers[s];
      sources.push({
        x: spk.position.x,
        y: spk.position.y,
        z: spk.position.z,
        freq: spk.userData.freq,
        phaseRad: ((spk.userData.phase || 0) * Math.PI) / 180,
        amp: spk.userData.amp,
        isReflected: false,
        reflGain: 1
      });
    }

    // 2) 벽면 1차 반사(거울상 + 반대 위상 Math.PI)
    for (let s = 0; s < speakers.length; s++) {
      const spk = speakers[s];
      const freq = spk.userData.freq;
      const phaseRad = ((spk.userData.phase || 0) * Math.PI) / 180;
      const amp = spk.userData.amp;

      for (let p = 0; p < planes.length; p++) {
        const pl = planes[p];
        if (pl.ref === 0) continue;

        toSpkTmp.subVectors(spk.position, pl.point);
        const signedDist = toSpkTmp.dot(pl.normal);
        if (signedDist <= 0) continue;

        const mirrored = spk.position.clone().addScaledVector(pl.normal, -2 * signedDist);
        const trans = Math.max(0, 1 - pl.ref - pl.abs);
        sources.push({
          x: mirrored.x,
          y: mirrored.y,
          z: mirrored.z,
          freq,
          phaseRad: phaseRad + Math.PI,
          amp,
          isReflected: true,
          reflGain: pl.ref * Math.max(0, 1 - pl.abs) * (1 - trans)
        });
      }
    }

    return sources;
  }

  function ensureBuffers(count) {
    if (posArr.length !== count * 3) {
      posArr = new Float32Array(count * 3);
      colArr = new Float32Array(count * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    }
  }

  function update(enabled, simTime, speed, dampingRatio, speakers, roomCorners, wallDefs) {
    if (!enabled || !speakers || speakers.length === 0 || !roomCorners || roomCorners.length < 8) {
      points.visible = false;
      return;
    }

    const planes = getWallPlanes(roomCorners, wallDefs, speakers);
    const sources = buildSources(speakers, planes);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < 8; i++) {
      const c = roomCorners[i];
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.z < minZ) minZ = c.z;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
      if (c.z > maxZ) maxZ = c.z;
    }

    const spanMax = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    const stepSize = Math.max(0.08, Math.min(PhysicsEngine.GRID_SPACING * 0.5, spanMax / 18));
    const nx = Math.max(2, Math.floor((maxX - minX) / stepSize) + 1);
    const ny = Math.max(2, Math.floor((maxY - minY) / stepSize) + 1);
    const nz = Math.max(2, Math.floor((maxZ - minZ) / stepSize) + 1);

    const insideCoords = [];
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + (ix / Math.max(1, nx - 1)) * (maxX - minX);
      for (let iy = 0; iy < ny; iy++) {
        const y = minY + (iy / Math.max(1, ny - 1)) * (maxY - minY);
        for (let iz = 0; iz < nz; iz++) {
          const z = minZ + (iz / Math.max(1, nz - 1)) * (maxZ - minZ);
          ptTmp.set(x, y, z);

          let inside = true;
          for (let p = 0; p < planes.length; p++) {
            if (ptTmp.clone().sub(planes[p].point).dot(planes[p].normal) < -stepSize * 0.5) {
              inside = false;
              break;
            }
          }
          if (inside) insideCoords.push(x, y, z);
        }
      }
    }

    const count = insideCoords.length / 3;
    ensureBuffers(count);

    const tPhase = simTime * speed;
    const gamma = Math.max(0, dampingRatio);

    for (let i = 0; i < count; i++) {
      const x = insideCoords[i * 3];
      const y = insideCoords[i * 3 + 1];
      const z = insideCoords[i * 3 + 2];

      let sumWave = 0;
      let maxWave = 0;
      let hasReflected = false;

      for (let s = 0; s < sources.length; s++) {
        const src = sources[s];
        const dx = x - src.x;
        const dy = y - src.y;
        const dz = z - src.z;
        const r = Math.hypot(dx, dy, dz);

        const lambda = PhysicsEngine.SPEED_OF_SOUND / src.freq;
        const k = (2 * Math.PI) / lambda;
        const distAtten = PhysicsEngine.GRID_SPACING / Math.max(PhysicsEngine.GRID_SPACING, r);
        const dampAtten = Math.exp(-gamma * r * 0.08);
        const mag = src.amp * src.reflGain * distAtten * dampAtten;

        const phase = k * r - k * PhysicsEngine.SPEED_OF_SOUND * tPhase + src.phaseRad;
        sumWave += mag * Math.cos(phase);
        maxWave += mag;
        if (src.isReflected && src.reflGain > 0) hasReflected = true;
      }

      const interfAmp = maxWave > 0 ? Math.min(1.5, Math.abs(sumWave) / maxWave) : 0;
      const waveStripe = maxWave > 0 ? Math.max(-1, Math.min(1, sumWave / maxWave)) : 0;
      const stripe = 0.5 + 0.5 * waveStripe;
      const shade = Math.min(1, stripe * Math.max(0.18, interfAmp));

      const boostRatio = Math.max(0, Math.min(1, (interfAmp - 0.85) / 0.65));
      const cancelRatio = Math.max(0, Math.min(1, (0.85 - interfAmp) / 0.85));

      posArr[i * 3] = x;
      posArr[i * 3 + 1] = y;
      posArr[i * 3 + 2] = z;

      if (hasReflected || sources.length > 1) {
        colArr[i * 3] = (0.16 + 0.78 * boostRatio) * shade;
        colArr[i * 3 + 1] = (0.52 - 0.22 * boostRatio + 0.14 * cancelRatio) * shade;
        colArr[i * 3 + 2] = (0.78 + 0.20 * cancelRatio - 0.42 * boostRatio) * shade;
      } else {
        colArr[i * 3] = 0.12 * shade;
        colArr[i * 3 + 1] = 0.60 * shade;
        colArr[i * 3 + 2] = 0.95 * shade;
      }
    }

    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    mat.size = Math.max(0.06, stepSize * 0.9);
    points.visible = count > 0;
  }

  return { update, points };
})();

let selectedObject = null;
const wallProxy = new THREE.Object3D();
scene.add(wallProxy);
let lastWallProxyPos = new THREE.Vector3();

// 슬라이더 <-> 숫자 입력칸 양방향 동기화
function bindSliderAndNumber(sliderId, numberId, onChange) {
  const slider = document.getElementById(sliderId);
  const num = document.getElementById(numberId);
  if (!slider || !num) return;

  slider.addEventListener('input', () => {
    const val = Number(slider.value);
    num.value = val;
    onChange(val);
  });

  num.addEventListener('input', () => {
    const val = Number(num.value);
    if (Number.isNaN(val)) return;
    slider.value = val;
    onChange(val);
  });
}

// 좌표 숫자 입력칸 동기화
function bindCoordInputs(obj) {
  ['x', 'y', 'z'].forEach(axis => {
    const el = document.getElementById(`coord-${axis}`);
    if (!el) return;
    el.addEventListener('input', () => {
      const val = Number(el.value);
      if (!Number.isNaN(val)) obj.position[axis] = val;
    });
  });
}

transformControls.addEventListener('objectChange', () => {
  if (!selectedObject) return;
  if (selectedObject.userData.type === 'wall') {
    const delta = new THREE.Vector3().subVectors(wallProxy.position, lastWallProxyPos);
    selectedObject.userData.wallDef.idx.forEach(idx => {
      roomMgr.roomCorners[idx].add(delta);
    });
    lastWallProxyPos.copy(wallProxy.position);
    roomMgr.rebuildRoomGeometry(selectedObject);
  } else {
    // 기즈모로 이동 시 인스펙터 좌표 입력칸 실시간 갱신
    ['x', 'y', 'z'].forEach(axis => {
      const el = document.getElementById(`coord-${axis}`);
      if (el) el.value = selectedObject.position[axis].toFixed(2);
    });
  }
});

// ==========================================
// 3D 오브젝트 선택 & 인스펙터
// ==========================================
function selectObject(obj) {
  selectedObject = obj;
  const typeBadge = document.getElementById('insp-type');
  const body = document.getElementById('inspector-body');

  if (obj.userData.type === 'wall') {
    const wDef = obj.userData.wallDef;
    typeBadge.textContent = '벽면';
    typeBadge.style.background = '#0284c7';
    typeBadge.style.color = '#fff';

    const center = new THREE.Vector3();
    wDef.idx.forEach(i => center.add(roomMgr.roomCorners[i]));
    center.multiplyScalar(0.25);
    wallProxy.position.copy(center);
    lastWallProxyPos.copy(center);
    transformControls.attach(wallProxy);

    const rPct = Math.round(wDef.ref * 100);
    const aPct = Math.round(wDef.abs * 100);
    const tPct = Math.max(0, 100 - rPct - aPct);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:#38bdf8; margin-bottom:4px;">${wDef.name}</div>
      <div class="control-row">
        <div class="control-header"><span>이 벽면의 반사율 (R)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-ref" min="0" max="100" step="1" value="${rPct}" />
          <input type="number" id="num-w-ref" min="0" max="100" step="1" value="${rPct}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>이 벽면의 흡수율 (A)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-abs" min="0" max="100" step="1" value="${aPct}" />
          <input type="number" id="num-w-abs" min="0" max="100" step="1" value="${aPct}" />
        </div>
      </div>
      <div style="font-size:11px; color:#94a3b8; display:flex; justify-content:space-between; background:#0f172a; padding:4px 8px; border-radius:4px;">
        <span>투과(유출)율 T = 100% - R - A :</span>
        <strong id="insp-w-trans" style="color:#38bdf8;">${tPct}%</strong>
      </div>
      <div class="control-row">
        <div class="control-header"><span>벽면 가로 확장 배율</span><span class="unit-label">x</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-sw" min="0.5" max="2.2" step="0.05" value="${wDef.scaleW}" />
          <input type="number" id="num-w-sw" min="0.3" max="4.0" step="0.05" value="${wDef.scaleW}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>벽면 세로 확장 배율</span><span class="unit-label">x</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-sh" min="0.5" max="2.2" step="0.05" value="${wDef.scaleH}" />
          <input type="number" id="num-w-sh" min="0.3" max="4.0" step="0.05" value="${wDef.scaleH}" />
        </div>
      </div>
    `;

    const syncWallRAT = (changed, val) => {
      let r = Math.round(wDef.ref * 100);
      let a = Math.round(wDef.abs * 100);
      if (changed === 'r') {
        r = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) a = 100 - r;
      } else {
        a = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) r = 100 - a;
      }
      wDef.ref = r / 100;
      wDef.abs = a / 100;
      document.getElementById('inp-w-ref').value = r;
      document.getElementById('num-w-ref').value = r;
      document.getElementById('inp-w-abs').value = a;
      document.getElementById('num-w-abs').value = a;
      document.getElementById('insp-w-trans').textContent = `${100 - r - a}%`;
      roomMgr.rebuildRoomGeometry(selectedObject);
    };

    bindSliderAndNumber('inp-w-ref', 'num-w-ref', (val) => syncWallRAT('r', val));
    bindSliderAndNumber('inp-w-abs', 'num-w-abs', (val) => syncWallRAT('a', val));

    const applyWallScale = (newSW, newSH) => {
      if (newSW <= 0.1 || newSH <= 0.1) return;
      const c = new THREE.Vector3();
      wDef.idx.forEach(i => c.add(roomMgr.roomCorners[i]));
      c.multiplyScalar(0.25);

      const ratioW = newSW / wDef.scaleW;
      const ratioH = newSH / wDef.scaleH;
      const p0 = roomMgr.roomCorners[wDef.idx[0]];
      const p1 = roomMgr.roomCorners[wDef.idx[1]];
      const p3 = roomMgr.roomCorners[wDef.idx[3]];
      const axisW = new THREE.Vector3().subVectors(p1, p0).normalize();
      const axisH = new THREE.Vector3().subVectors(p3, p0).normalize();

      wDef.idx.forEach(idx => {
        const v = roomMgr.roomCorners[idx].clone().sub(c);
        const compW = v.dot(axisW);
        const compH = v.dot(axisH);
        const rest = v.clone().sub(axisW.clone().multiplyScalar(compW)).sub(axisH.clone().multiplyScalar(compH));
        roomMgr.roomCorners[idx].copy(c)
          .add(rest)
          .add(axisW.clone().multiplyScalar(compW * ratioW))
          .add(axisH.clone().multiplyScalar(compH * ratioH));
      });

      wDef.scaleW = newSW;
      wDef.scaleH = newSH;
      roomMgr.rebuildRoomGeometry(selectedObject);
    };

    bindSliderAndNumber('inp-w-sw', 'num-w-sw', (val) => applyWallScale(val, wDef.scaleH));
    bindSliderAndNumber('inp-w-sh', 'num-w-sh', (val) => applyWallScale(wDef.scaleW, val));

  } else if (obj.userData.type === 'obstacle') {
    typeBadge.textContent = '장애물';
    typeBadge.style.background = '#e11d48';
    typeBadge.style.color = '#fff';
    transformControls.attach(obj);

    const rPct = Math.round((obj.userData.ref !== undefined ? obj.userData.ref : 0.85) * 100);
    const aPct = Math.round((obj.userData.abs !== undefined ? obj.userData.abs : 0.15) * 100);
    const tPct = Math.max(0, 100 - rPct - aPct);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:#fda4af;">${obj.userData.name}</div>
      <div class="coord-grid">
        <div class="coord-item"><span>X 좌표 (m)</span><input type="number" id="coord-x" step="0.1" value="${obj.position.x.toFixed(2)}" /></div>
        <div class="coord-item"><span>Y 좌표 (m)</span><input type="number" id="coord-y" step="0.1" value="${obj.position.y.toFixed(2)}" /></div>
        <div class="coord-item"><span>Z 좌표 (m)</span><input type="number" id="coord-z" step="0.1" value="${obj.position.z.toFixed(2)}" /></div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>가로 길이 (X)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-w" min="0.2" max="4.0" step="0.1" value="${obj.scale.x}" />
          <input type="number" id="num-o-w" min="0.1" max="10.0" step="0.1" value="${obj.scale.x}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>높이 (Y)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-h" min="0.2" max="3.0" step="0.1" value="${obj.scale.y}" />
          <input type="number" id="num-o-h" min="0.1" max="10.0" step="0.1" value="${obj.scale.y}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>세로 깊이 (Z)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-d" min="0.2" max="4.0" step="0.1" value="${obj.scale.z}" />
          <input type="number" id="num-o-d" min="0.1" max="10.0" step="0.1" value="${obj.scale.z}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>장애물 반사율 (R)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-ref" min="0" max="100" step="1" value="${rPct}" />
          <input type="number" id="num-o-ref" min="0" max="100" step="1" value="${rPct}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>장애물 흡수율 (A)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-abs" min="0" max="100" step="1" value="${aPct}" />
          <input type="number" id="num-o-abs" min="0" max="100" step="1" value="${aPct}" />
        </div>
      </div>
      <div style="font-size:11px; color:#94a3b8; display:flex; justify-content:space-between; background:#0f172a; padding:4px 8px; border-radius:4px;">
        <span>장애물 투과율 T = 100% - R - A :</span>
        <strong id="insp-o-trans" style="color:#fda4af;">${tPct}%</strong>
      </div>
      <button class="danger" id="btn-del-obs" style="margin-top:4px;">이 장애물 삭제 (Delete)</button>
    `;

    bindCoordInputs(obj);
    bindSliderAndNumber('inp-o-w', 'num-o-w', (val) => { if (val > 0.05) obj.scale.x = val; });
    bindSliderAndNumber('inp-o-h', 'num-o-h', (val) => { if (val > 0.05) obj.scale.y = val; });
    bindSliderAndNumber('inp-o-d', 'num-o-d', (val) => { if (val > 0.05) obj.scale.z = val; });

    const syncObsRAT = (changed, val) => {
      let r = Math.round(obj.userData.ref * 100);
      let a = Math.round(obj.userData.abs * 100);
      if (changed === 'r') {
        r = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) a = 100 - r;
      } else {
        a = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) r = 100 - a;
      }
      obj.userData.ref = r / 100;
      obj.userData.abs = a / 100;
      document.getElementById('inp-o-ref').value = r;
      document.getElementById('num-o-ref').value = r;
      document.getElementById('inp-o-abs').value = a;
      document.getElementById('num-o-abs').value = a;
      document.getElementById('insp-o-trans').textContent = `${100 - r - a}%`;
    };

    bindSliderAndNumber('inp-o-ref', 'num-o-ref', (val) => syncObsRAT('r', val));
    bindSliderAndNumber('inp-o-abs', 'num-o-abs', (val) => syncObsRAT('a', val));

    document.getElementById('btn-del-obs').addEventListener('click', () => {
      roomMgr.removeObstacle(obj);
      deselectObject();
    });

  } else if (obj.userData.type === 'speaker') {
    typeBadge.textContent = '음원';
    typeBadge.style.background = '#0284c7';
    typeBadge.style.color = '#fff';
    transformControls.attach(obj);

    const initLambda = (PhysicsEngine.SPEED_OF_SOUND / obj.userData.freq).toFixed(3);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:${obj.userData.colorHex || '#38bdf8'};">${obj.userData.name}</div>
      <div class="coord-grid">
        <div class="coord-item"><span>X 좌표 (m)</span><input type="number" id="coord-x" step="0.1" value="${obj.position.x.toFixed(2)}" /></div>
        <div class="coord-item"><span>Y 좌표 (m)</span><input type="number" id="coord-y" step="0.1" value="${obj.position.y.toFixed(2)}" /></div>
        <div class="coord-item"><span>Z 좌표 (m)</span><input type="number" id="coord-z" step="0.1" value="${obj.position.z.toFixed(2)}" /></div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>개별 진동수 (f)</span><span class="unit-label">Hz</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-freq" min="60" max="450" step="1" value="${obj.userData.freq}" />
          <input type="number" id="num-s-freq" min="20" max="1000" step="1" value="${obj.userData.freq}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>개별 파장 (λ = v / f 연동)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-lam" min="0.76" max="5.72" step="0.01" value="${initLambda}" />
          <input type="number" id="num-s-lam" min="0.34" max="17.15" step="0.01" value="${initLambda}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>초기 위상 (φ₀)</span><span class="unit-label">°</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-phase" min="0" max="360" step="5" value="${obj.userData.phase}" />
          <input type="number" id="num-s-phase" min="0" max="360" step="1" value="${obj.userData.phase}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>음원 진폭 / 세기 (A)</span><span class="unit-label">배</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-amp" min="0.1" max="2.5" step="0.1" value="${obj.userData.amp}" />
          <input type="number" id="num-s-amp" min="0.0" max="5.0" step="0.1" value="${obj.userData.amp}" />
        </div>
      </div>
      <button class="danger" id="btn-del-spk" style="margin-top:4px;">이 음원 삭제 (Delete)</button>
    `;

    bindCoordInputs(obj);

    const syncFreqAndLambda = (newFreq) => {
      if (newFreq <= 1) return;
      obj.userData.freq = newFreq;
      const lam = Number((PhysicsEngine.SPEED_OF_SOUND / newFreq).toFixed(3));
      document.getElementById('inp-s-freq').value = newFreq;
      document.getElementById('num-s-freq').value = newFreq;
      document.getElementById('inp-s-lam').value = lam;
      document.getElementById('num-s-lam').value = lam;
    };

    bindSliderAndNumber('inp-s-freq', 'num-s-freq', (val) => syncFreqAndLambda(val));
    bindSliderAndNumber('inp-s-lam', 'num-s-lam', (val) => {
      if (val > 0.05) syncFreqAndLambda(Number((PhysicsEngine.SPEED_OF_SOUND / val).toFixed(1)));
    });
    bindSliderAndNumber('inp-s-phase', 'num-s-phase', (val) => { obj.userData.phase = val; });
    bindSliderAndNumber('inp-s-amp', 'num-s-amp', (val) => { if (val >= 0) obj.userData.amp = val; });

    document.getElementById('btn-del-spk').addEventListener('click', () => {
      roomMgr.removeSpeaker(obj);
      deselectObject();
    });

  } else {
    typeBadge.textContent = '마이크';
    typeBadge.style.background = '#059669';
    typeBadge.style.color = '#fff';
    transformControls.attach(obj);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:#34d399;">${obj.userData.name}</div>
      <div class="coord-grid">
        <div class="coord-item"><span>X 좌표 (m)</span><input type="number" id="coord-x" step="0.1" value="${obj.position.x.toFixed(2)}" /></div>
        <div class="coord-item"><span>Y 좌표 (m)</span><input type="number" id="coord-y" step="0.1" value="${obj.position.y.toFixed(2)}" /></div>
        <div class="coord-item"><span>Z 좌표 (m)</span><input type="number" id="coord-z" step="0.1" value="${obj.position.z.toFixed(2)}" /></div>
      </div>
      <div style="font-size:11.5px; color:#cbd5e1; margin-top:4px; line-height:1.45;">
        좌측 하단 수식 패널에서 이 마이크 좌표 기준의 파장, 순간 음압 중첩식, 실효 음압(RMS) 대입 과정을 실시간으로 확인할 수 있습니다.
      </div>
    `;
    bindCoordInputs(obj);
  }

  roomMgr.rebuildRoomGeometry(selectedObject);
}

function deselectObject() {
  selectedObject = null;
  transformControls.detach();
  document.getElementById('insp-type').textContent = '미선택';
  document.getElementById('insp-type').style.background = '#334155';
  document.getElementById('inspector-body').innerHTML =
    `<div class="inspector-empty">3D 화면에서 마이크, 음원, 장애물 또는 벽면을 클릭하세요.<br/>(음원을 클릭하면 진동수·파장·위상·진폭·좌표를 개별 제어합니다)</div>`;
  roomMgr.rebuildRoomGeometry(null);
}

// Raycaster 클릭 선택
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let pointerDownPos = { x: 0, y: 0 };

renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) return;
  if (transformControls.dragging) return;

  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects([...roomMgr.selectableObjects, ...roomMgr.wallMeshes], false);
  if (hits.length > 0) {
    selectObject(hits[0].object);
  } else {
    deselectObject();
  }
});

const pressedKeys = new Set();

window.addEventListener('keydown', (e) => {
  if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  const k = e.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'q', 'e', 'shift'].includes(k)) {
    e.stopImmediatePropagation();
    pressedKeys.add(k);
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedObject) {
    if (selectedObject.userData.type === 'obstacle') {
      roomMgr.removeObstacle(selectedObject);
      deselectObject();
    } else if (selectedObject.userData.type === 'speaker') {
      roomMgr.removeSpeaker(selectedObject);
      deselectObject();
    }
  }
});

window.addEventListener('keyup', (e) => {
  pressedKeys.delete(e.key.toLowerCase());
});

window.addEventListener('blur', () => {
  pressedKeys.clear();
});

const camForward = new THREE.Vector3();
const camRight = new THREE.Vector3();
const camMoveDelta = new THREE.Vector3();

function updateWASDQECamera(dt) {
  if (pressedKeys.size === 0) return;

  const moveW = pressedKeys.has('w') ? 1 : 0;
  const moveS = pressedKeys.has('s') ? 1 : 0;
  const moveA = pressedKeys.has('a') ? 1 : 0;
  const moveD = pressedKeys.has('d') ? 1 : 0;
  const moveQ = pressedKeys.has('q') ? 1 : 0; // Q: 상승
  const moveE = pressedKeys.has('e') ? 1 : 0; // E: 하강

  const forwardInput = moveW - moveS;
  const rightInput = moveD - moveA;
  const upInput = moveQ - moveE;
  if (forwardInput === 0 && rightInput === 0 && upInput === 0) return;

  const distToTarget = camera.position.distanceTo(orbit.target);
  const baseSpeed = Math.max(3.5, distToTarget * 0.75);
  const speed = baseSpeed * (pressedKeys.has('shift') ? 2.5 : 1.0) * dt;

  camera.getWorldDirection(camForward);
  camForward.y = 0;
  if (camForward.lengthSq() < 1e-6) camForward.set(0, 0, -1);
  camForward.normalize();

  camRight.crossVectors(camForward, camera.up).normalize();

  camMoveDelta
    .set(0, 0, 0)
    .addScaledVector(camForward, forwardInput * speed)
    .addScaledVector(camRight, rightInput * speed);
  camMoveDelta.y += upInput * speed;

  camera.position.add(camMoveDelta);
  orbit.target.add(camMoveDelta);
}

// ==========================================
// 좌측 실시간 수식 대입 패널 렌더링 (50ms 주기 갱신)
// ==========================================
let lastFormulaUpdate = 0;
function updateFormulaHUD(now, micInstP, micRmsP, micDispMag, avgWallRef, avgWallAbs) {
  if (now - lastFormulaUpdate < 60) return;
  lastFormulaUpdate = now;

  const containerEl = document.getElementById('formula-content');
  const badgeEl = document.getElementById('interference-badge');
  const speakers = roomMgr.speakers;

  if (speakers.length === 0) {
    badgeEl.textContent = '음원 대기 중';
    badgeEl.style.background = '#334155';
    badgeEl.style.color = '#cbd5e1';
    containerEl.innerHTML = `<div class="formula-empty">우측에서 [+ 음원 추가]를 눌러 음원을 배치하면 마이크 위치 기준 6가지 물리 공식과 실시간 대입값이 표시됩니다.</div>`;
    return;
  }

  const mp = roomMgr.micMesh.position;
  const s1 = speakers[0];
  const f1 = s1.userData.freq || 180;
  const lam1 = PhysicsEngine.SPEED_OF_SOUND / f1;
  const k1 = (2 * Math.PI) / lam1;
  const r1 = Math.max(0.05, mp.distanceTo(s1.position));
  const a1 = s1.userData.amp !== undefined ? s1.userData.amp : 1.0;
  const att1 = a1 / r1;

  // ① 파장 및 파수 관계식 (1.0 단위 = 1 m 기준)
  const c1 = `
    <div class="formula-card">
      <div class="f-label">① 파장 및 파수 관계식 (1m 기준 · 음원 #1)</div>
      <div class="f-sym">λ = v / f , &nbsp;&nbsp; k = 2π / λ</div>
      <div class="f-sub">
        λ = ${PhysicsEngine.SPEED_OF_SOUND.toFixed(1)} / ${f1.toFixed(0)} = <strong>${lam1.toFixed(2)} m</strong>, &nbsp;
        k = 2π / ${lam1.toFixed(2)} = <strong>${k1.toFixed(2)} rad/m</strong>
      </div>
    </div>
  `;

  // ② 3D 구면파 거리 감쇠 공식 (1/r)
  const c2 = `
    <div class="formula-card">
      <div class="f-label">② 3차원 구면파 거리 감쇠 법칙 (1/r 감쇠)</div>
      <div class="f-sym">P_amp(r) = A₀ / r</div>
      <div class="f-sub">
        P_amp(${r1.toFixed(2)} m) = ${a1.toFixed(2)} / ${r1.toFixed(2)} = <strong>${att1.toFixed(3)} Pa</strong>
      </div>
    </div>
  `;

  // ③ 3D FDTD 파동 방정식 (매질 복원력 및 공기 감쇠)
  const c3 = `
    <div class="formula-card">
      <div class="f-label">③ 3차원 파동 방정식 (FDTD 격자 전파 & 고립계 감쇠)</div>
      <div class="f-sym">∂²P/∂t² = v²(∂²P/∂x² + ∂²P/∂y² + ∂²P/∂z²) - γ(∂P/∂t)</div>
      <div class="f-sub">
        v = 343.0 m/s, &nbsp; γ = ${state.damping.toFixed(1)}% &nbsp;→&nbsp; 마이크 순간 음압 P(t) = <strong>${micInstP >= 0 ? '+' : ''}${micInstP.toFixed(3)} Pa</strong>
      </div>
    </div>
  `;

  // ④ 상대 에너지 비율 판정 + 교과서 경로차(동일 진동수) / 맥놀이(다른 진동수) 자동 분기
  let c4 = '';
  if (speakers.length >= 2) {
    const s2 = speakers[1];
    const f2 = s2.userData.freq || 180;
    const r2 = Math.max(0.05, mp.distanceTo(s2.position));
    const deltaR = Math.abs(r1 - r2);
    const halfLam = lam1 * 0.5;
    const deltaPhase0 = Math.abs((s1.userData.phase || 0) - (s2.userData.phase || 0)) % 360;
    const phasePathShift = ((deltaPhase0 > 180 ? 360 - deltaPhase0 : deltaPhase0) / 360) * lam1;
    const halfWaveMultiple = (deltaR + phasePathShift) / halfLam;

    // 벽면 1차 반사·장애물 투과를 반영한 무간섭 기준 에너지(제곱합 루트) P_ref 계산
    const roomCenterRef = new THREE.Vector3();
    const cCorners = roomMgr.roomCorners;
    if (cCorners && cCorners.length >= 8) {
      for (let cIdx = 0; cIdx < 8; cIdx++) roomCenterRef.add(cCorners[cIdx]);
      roomCenterRef.multiplyScalar(1 / 8);
    }
    const refWallPlanes = [];
    if (cCorners && cCorners.length >= 8 && roomMgr.wallDefs) {
      for (let w = 0; w < roomMgr.wallDefs.length; w++) {
        const wDef = roomMgr.wallDefs[w];
        const ref = wDef.ref || 0;
        if (ref <= 0.005) continue;
        const p0 = cCorners[wDef.idx[0]];
        const p1 = cCorners[wDef.idx[1]];
        const p2 = cCorners[wDef.idx[2]];
        const normal = new THREE.Vector3()
          .subVectors(p1, p0)
          .cross(new THREE.Vector3().subVectors(p2, p0));
        if (normal.lengthSq() < 1e-8) continue;
        normal.normalize();
        if (normal.dot(new THREE.Vector3().subVectors(roomCenterRef, p0)) < 0) {
          normal.negate();
        }
        refWallPlanes.push({ point: p0, normal, ref });
      }
    }

    let powerRef = 0;
    for (let i = 0; i < speakers.length; i++) {
      const sp = speakers[i];
      const dist = Math.max(0.05, mp.distanceTo(sp.position));
      const spAmp = sp.userData.amp !== undefined ? sp.userData.amp : 1.0;
      let trans = 1.0;
      for (let o = 0; o < roomMgr.obstacles.length; o++) {
        const obs = roomMgr.obstacles[o];
        if (PhysicsEngine.segmentIntersectsBox(sp.position.x, sp.position.y, sp.position.z, mp.x, mp.y, mp.z, obs)) {
          const rObs = obs.userData.ref !== undefined ? obs.userData.ref : 0.85;
          const aObs = obs.userData.abs !== undefined ? obs.userData.abs : 0.15;
          trans *= Math.max(0, 1.0 - rObs - aObs);
        }
      }
      const pSingle = (spAmp * trans) / dist;
      powerRef += pSingle * pSingle;

      for (let wp = 0; wp < refWallPlanes.length; wp++) {
        const { point, normal, ref } = refWallPlanes[wp];
        const signedDist = new THREE.Vector3().subVectors(sp.position, point).dot(normal);
        if (signedDist <= 0) continue;
        const mirroredPos = sp.position.clone().addScaledVector(normal, -2 * signedDist);
        const rMir = Math.max(0.05, mirroredPos.distanceTo(mp));
        const pRefl = (spAmp * ref) / rMir;
        powerRef += pRefl * pRefl;
      }
    }
    const pRef = Math.max(1e-4, Math.sqrt(powerRef));
    const energyRatio = micRmsP / pRef;

    const isSameFreq = Math.abs(f1 - f2) < 1.5;

    if (energyRatio < 0.65) {
      badgeEl.textContent = `🔇 상쇄 간섭 (기준 대비 ${Math.round(energyRatio * 100)}%)`;
      badgeEl.style.background = '#1d4ed8';
      badgeEl.style.color = '#fff';
    } else if (energyRatio > 1.25) {
      badgeEl.textContent = `🔊 보강 간섭 (기준 대비 ${Math.round(energyRatio * 100)}%)`;
      badgeEl.style.background = '#dc2626';
      badgeEl.style.color = '#fff';
    } else {
      badgeEl.textContent = isSameFreq
        ? `〰️ 부분 간섭 (기준 대비 ${Math.round(energyRatio * 100)}%)`
        : `〰️ 맥놀이 간섭 (Δf = ${Math.abs(f1 - f2).toFixed(0)} Hz)`;
      badgeEl.style.background = '#0f766e';
      badgeEl.style.color = '#fff';
    }

    if (isSameFreq) {
      const nearestInt = Math.round(halfWaveMultiple);
      const parityText = (nearestInt % 2 === 0) ? `짝수 배(${nearestInt}배 → 이론 보강)` : `홀수 배(${nearestInt}배 → 이론 상쇄)`;
      c4 = `
        <div class="formula-card">
          <div class="f-label">④ 교과서 경로차(Δr) 및 상대 음압 비율 판정</div>
          <div class="f-sym">Δr = |r₁ - r₂| = (λ/2) × N , &nbsp;&nbsp; 비율 = P_rms / P_ref</div>
          <div class="f-sub">
            Δr = <strong>${deltaR.toFixed(2)} m</strong> = 반파장(${halfLam.toFixed(2)} m)의 <strong>${halfWaveMultiple.toFixed(2)}배 [${parityText}]</strong><br/>
            실측 P_rms = <strong>${micRmsP.toFixed(3)} Pa</strong> (기준 대비 <strong>${Math.round(energyRatio * 100)}%</strong>)
          </div>
        </div>
      `;
    } else {
      const fBeat = Math.abs(f1 - f2);
      c4 = `
        <div class="formula-card">
          <div class="f-label">④ 이종 진동수 맥놀이(Beat) 및 상대 음압 비율 판정</div>
          <div class="f-sym">f_beat = |f₁ - f₂| , &nbsp;&nbsp; 비율 = P_rms / P_ref</div>
          <div class="f-sub">
            맥놀이 진동수 f_beat = |${f1.toFixed(0)} - ${f2.toFixed(0)}| = <strong>${fBeat.toFixed(1)} Hz</strong> (주기 ${(1 / Math.max(0.1, fBeat)).toFixed(2)} s)<br/>
            실측 P_rms = <strong>${micRmsP.toFixed(3)} Pa</strong> (기준 대비 <strong>${Math.round(energyRatio * 100)}%</strong>)
          </div>
        </div>
      `;
    }
  } else {
    badgeEl.textContent = '단일 음원 전파·반사 중';
    badgeEl.style.background = '#0284c7';
    badgeEl.style.color = '#fff';

    c4 = `
      <div class="formula-card">
        <div class="f-label">④ 마이크 실효 음압(RMS)</div>
        <div class="f-sym">P_rms = √( ⟨P(t)²⟩ )</div>
        <div class="f-sub">
          음원 #1 거리 r₁ = ${r1.toFixed(2)} m (벽면 반사파 포함) → P_rms = <strong>${micRmsP.toFixed(3)} Pa</strong>
        </div>
      </div>
    `;
  }

  // ⑤ 경계면 반사율(R)·흡수율(A)·투과율(T) 에너지 보존 공식
  const rPct = Math.round(avgWallRef * 100);
  const aPct = Math.round(avgWallAbs * 100);
  const tPct = Math.max(0, 100 - rPct - aPct);
  const c5 = `
    <div class="formula-card">
      <div class="f-label">⑤ 경계면 에너지 보존 (반사율 R + 흡수율 A + 투과율 T = 100%)</div>
      <div class="f-sym">R + A + T = 1 , &nbsp;&nbsp; T = max(0, 1 - R - A)</div>
      <div class="f-sub">
        평균 벽면: R = <strong>${rPct}%</strong>, &nbsp; A = <strong>${aPct}%</strong>, &nbsp; T = <strong>${tPct}%</strong>
      </div>
    </div>
  `;

  // ⑥ 종파 매질 입자 변위 공식 (음압 기울기 -∇P)
  const c6 = `
    <div class="formula-card">
      <div class="f-label">⑥ 종파 매질 변위 (음압 기울기 기반 입자 진동)</div>
      <div class="f-sym">Δx⃗ = -C · ∇P(x, y, z, t)</div>
      <div class="f-sub">
        마이크 위치 매질 변위 크기 |Δx⃗| = <strong>${(micDispMag * 100).toFixed(2)} cm</strong>
      </div>
    </div>
  `;

  containerEl.innerHTML = c1 + c2 + c3 + c4 + c5 + c6;
}

// ==========================================
// 실시간 물리 프레임 업데이트 (비직교 벽면 경계 조건 포함)
// ==========================================
let simAccumulator = 0;
const FIXED_SIM_DT = 1 / 120;
function updatePhysicsFrame(now, scaledDt) {
  const fdtd = PhysicsEngine.fdtd;
  fdtd.updateObstacleMask(roomMgr.basePositions, roomMgr.obstacles);

  const wallProps = {};
  let refSum = 0, absSum = 0;
  roomMgr.wallDefs.forEach(w => {
    wallProps[w.id] = { ref: w.ref, abs: w.abs };
    refSum += w.ref;
    absSum += w.abs;
  });
  const avgWallRef = refSum / roomMgr.wallDefs.length;
  const avgWallAbs = absSum / roomMgr.wallDefs.length;

  // 시간 배속(state.speed)에 정확히 비례하여 고정 간격 물리 스텝 진행 -> 배속 변경 시에도 진폭(색깔) 불변
  simAccumulator = Math.min(simAccumulator + scaledDt, FIXED_SIM_DT * 6);
  while (simAccumulator >= FIXED_SIM_DT) {
    state.time += FIXED_SIM_DT;
    simAccumulator -= FIXED_SIM_DT;
    fdtd.step(roomMgr.speakers, roomMgr.basePositions, wallProps, state.damping, state.time);
  }

  waveField3D.update(
    state.viewMode === 'wavelength',
    state.time,
    state.speed,
    state.damping,
    roomMgr.speakers,
    roomMgr.roomCorners,
    roomMgr.wallDefs
  );

  interfField3D.update(
    state.viewMode === 'interfPattern',
    state.damping,
    roomMgr.speakers,
    roomMgr.roomCorners,
    roomMgr.wallDefs
  );

  const nx = fdtd.nx, ny = fdtd.ny, nz = fdtd.nz;
  const strideX = ny * nz;
  const strideY = nz;
  const pC = fdtd.pCurr;
  const rmsArr = fdtd.rmsVal;

  // 마이크 가장 가까운 셀의 순간 음압 및 RMS 추출
  const micIdx = fdtd.findNearestCell(roomMgr.micMesh.position, roomMgr.basePositions);
  const micInstP = pC ? pC[micIdx] : 0;
  const micRmsP = rmsArr ? rmsArr[micIdx] : 0;
  document.getElementById('target-rms').textContent = `${micRmsP.toFixed(3)} Pa`;

  const posAttr = roomMgr.pointGeo.attributes.position;
  const colAttr = roomMgr.pointGeo.attributes.color;
  let micDispMag = 0;

  const hideBaseGrid = state.viewMode === 'wavelength' || state.viewMode === 'interfPattern';
  scene.traverse((obj) => {
    if (obj && obj.isPoints && obj !== waveField3D.points && obj !== interfField3D.points) {
      obj.visible = !hideBaseGrid;
    }
  });

  for (let ix = 0; ix < nx; ix++) {
    const offX = ix * strideX;
    for (let iy = 0; iy < ny; iy++) {
      const offXY = offX + iy * strideY;
      for (let iz = 0; iz < nz; iz++) {
        const i = offXY + iz;
        const bx = roomMgr.basePositions[i * 3];
        const by = roomMgr.basePositions[i * 3 + 1];
        const bz = roomMgr.basePositions[i * 3 + 2];

        const instP = pC[i];

        // 3D 음압 기울기(-∇P)로 실제 종파 입자 진동 방향과 변위 계산 (경계면에서는 자동 0으로 고정단 처리)
        const gx = (ix > 0 && ix < nx - 1) ? (pC[i - strideX] - pC[i + strideX]) * 0.5 : 0;
        const gy = (iy > 0 && iy < ny - 1) ? (pC[i - strideY] - pC[i + strideY]) * 0.5 : 0;
        const gz = (iz > 0 && iz < nz - 1) ? (pC[i - 1]       - pC[i + 1])       * 0.5 : 0;

        // 시각적 입자 변위 민감도(최대 0.025m 클램프)
        const dispGain = 0.024;
        let dispX = gx * dispGain;
        let dispY = gy * dispGain;
        let dispZ = gz * dispGain;

        const mag = Math.hypot(dispX, dispY, dispZ);
        if (mag > 0.025) {
          const sc = 0.025 / mag;
          dispX *= sc; dispY *= sc; dispZ *= sc;
        }
        if (i === micIdx) micDispMag = Math.hypot(dispX, dispY, dispZ);

        posAttr.setXYZ(i, bx + dispX, by + dispY, bz + dispZ);

        if (state.viewMode === 'pressure') {
          // 순간 음압(밀·소) 색상 민감도
          const pressSens = 0.55;
          const normP = Math.max(-1, Math.min(1, instP / pressSens));
          if (normP >= 0) {
            colAttr.setXYZ(i, 0.12 + 0.88 * normP, 0.16 + 0.06 * normP, 0.24 - 0.04 * normP);
          } else {
            const neg = -normP;
            colAttr.setXYZ(i, 0.12 + 0.03 * neg, 0.16 + 0.29 * neg, 0.24 + 0.76 * neg);
          }
        } else {
          // 보강·상쇄 모드 색상 민감도 (방 최대 rms 기준 대비 대비 강조)
          let maxFieldRms = 1e-4;
          if (rmsArr) {
            for (let rIdx = 0; rIdx < rmsArr.length; rIdx++) {
              if (rmsArr[rIdx] > maxFieldRms) maxFieldRms = rmsArr[rIdx];
            }
          }
          const cellRms = rmsArr ? rmsArr[i] : 0;
          const interfSens = 0.85;
          const rawT = Math.max(0, Math.min(1, cellRms / (maxFieldRms * interfSens)));
          const t = Math.pow(rawT, 0.7);
          colAttr.setXYZ(
            i,
            0.10 + 0.90 * t,
            0.18 + 0.62 * t * (1.0 - 0.25 * t),
            0.34 * (1.0 - t) + 0.12 * t
          );
        }
      }
    }
  }

  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;

  updateFormulaHUD(now, micInstP, micRmsP, micDispMag, avgWallRef, avgWallAbs);
}

// ==========================================
// 자동 최적화 알고리즘 (동적 방 크기·비직교 벽면 적응형 해석해 + 경사하강법)
// ==========================================
function runOptimization(mode) {
  const statusEl = document.getElementById('opt-status');
  if (roomMgr.speakers.length < 2) {
    statusEl.innerHTML = `<span style="color:#f87171;">최소 2개 이상의 음원을 먼저 추가해주세요!</span>`;
    return;
  }

  statusEl.innerHTML = `<span style="color:#38bdf8;">변형된 공간 기하학 분석 및 경사하강법 수렴 중...</span>`;

  setTimeout(() => {
    const mp = roomMgr.micMesh.position;
    const c = roomMgr.roomCorners;

    // 1. 현재 변형된 방의 실제 모서리 평균 길이 및 중심점 동적 산출 (1m 소형 방도 그대로 반영)
    const lenX = (c[0].distanceTo(c[1]) + c[3].distanceTo(c[2]) + c[4].distanceTo(c[5]) + c[7].distanceTo(c[6])) * 0.25;
    const lenY = (c[0].distanceTo(c[4]) + c[1].distanceTo(c[5]) + c[2].distanceTo(c[6]) + c[3].distanceTo(c[7])) * 0.25;
    const lenZ = (c[0].distanceTo(c[3]) + c[1].distanceTo(c[2]) + c[4].distanceTo(c[7]) + c[5].distanceTo(c[6])) * 0.25;
    const minRoomDim = Math.max(0.5, Math.min(lenX, lenY, lenZ));

    const roomCenter = new THREE.Vector3();
    for (let i = 0; i < 8; i++) roomCenter.add(c[i]);
    roomCenter.multiplyScalar(1 / 8);

    // 2. 방의 6개 변형 벽면(기울어진 벽 포함)의 안쪽 법선 평면 구성
    const wallPlanes = roomMgr.wallDefs.map(wDef => {
      const p0 = c[wDef.idx[0]];
      const p1 = c[wDef.idx[1]];
      const p2 = c[wDef.idx[2]];
      const normal = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0)).normalize();
      if (normal.dot(new THREE.Vector3().subVectors(roomCenter, p0)) < 0) normal.negate();
      return { point: p0, normal };
    });

    // 임의의 좌표를 기울어진 방 벽면 안쪽(여백 margin)으로 강제 보정하는 함수
    const wallMargin = Math.min(0.45, minRoomDim * 0.12);
    const clampInsideRoom = (pos) => {
      for (let i = 0; i < wallPlanes.length; i++) {
        const { point, normal } = wallPlanes[i];
        const signedDist = new THREE.Vector3().subVectors(pos, point).dot(normal);
        if (signedDist < wallMargin) {
          pos.addScaledVector(normal, wallMargin - signedDist);
        }
      }
      return pos;
    };

    // 3. 마이크 메쉬(0.10m 큐브 -> 대각 반경 ~0.087m) + 음원 반경(0.055m) 기반 실제 비충돌 최소 거리
    const micParams = roomMgr.micMesh.geometry && roomMgr.micMesh.geometry.parameters;
    const micHalfMax = micParams
      ? Math.hypot(micParams.width || 0.1, micParams.height || 0.1, micParams.depth || 0.1) * 0.5
      : 0.087;
    const spkRadius1 = (roomMgr.speakers[0].geometry && roomMgr.speakers[0].geometry.parameters && roomMgr.speakers[0].geometry.parameters.radius) || 0.055;
    const spkRadius2 = (roomMgr.speakers[1].geometry && roomMgr.speakers[1].geometry.parameters && roomMgr.speakers[1].geometry.parameters.radius) || 0.055;

    const minMicDist1 = micHalfMax + spkRadius1 + 0.015;
    const minMicDist2 = micHalfMax + spkRadius2 + 0.015;
    const minMicDist = Math.max(minMicDist1, minMicDist2);
    const minSepDist = Math.max(spkRadius1 + spkRadius2 + 0.02, minRoomDim * 0.14);
    const baseRadius = Math.max(minMicDist + 0.05, minRoomDim * 0.26);

    // 스피커가 마이크 메쉬와 겹치지 않도록 바깥으로 강제 밀어내는 함수
    const keepClearOfMic = (pos, minDist) => {
      const offset = new THREE.Vector3().subVectors(pos, mp);
      const dist = offset.length();
      if (dist < minDist) {
        if (dist < 1e-5) offset.set(1, 0, 0);
        else offset.divideScalar(dist);
        pos.copy(mp).addScaledVector(offset, minDist);
      }
      return pos;
    };

    const s1 = roomMgr.speakers[0];
    const s2 = roomMgr.speakers[1];

    const freq = s1.userData.freq || 180;
    s2.userData.freq = freq;
    const lambda = PhysicsEngine.SPEED_OF_SOUND / freq;

    const a1 = Math.max(0.1, s1.userData.amp !== undefined ? s1.userData.amp : 1.0);
    const a2 = Math.max(0.1, s2.userData.amp !== undefined ? s2.userData.amp : 1.0);

    // 4. [1단계] 3D 공간(X, Y, Z) 및 위상 다중 시드 생성
    const dirVec = new THREE.Vector3().subVectors(roomCenter, mp);
    dirVec.y = 0;
    if (dirVec.lengthSq() < 0.01) dirVec.set(1, 0, 0);
    dirVec.normalize();
    const baseAngle = Math.atan2(dirVec.z, dirVec.x);
    const basePhase1 = s1.userData.phase || 0;
    const ySpan = Math.max(0.05, lenY * 0.28);

    const enforceConstraints = () => {
      clampInsideRoom(s1.position);
      clampInsideRoom(s2.position);
      keepClearOfMic(s1.position, minMicDist1);
      keepClearOfMic(s2.position, minMicDist2);
      clampInsideRoom(s1.position);
      clampInsideRoom(s2.position);
    };

    const placeSeed = (angleRad, r1Val, r2Val, y1Val, y2Val, phase2Val) => {
      const cosA = Math.cos(angleRad);
      const sinA = Math.sin(angleRad);
      s1.position.set(mp.x - cosA * r1Val, y1Val, mp.z - sinA * r1Val);
      s2.position.set(mp.x + cosA * r2Val, y2Val, mp.z + sinA * r2Val);
      enforceConstraints();
      s2.userData.phase = ((phase2Val % 360) + 360) % 360;
    };

    const candidateSeeds = [];
    const angleOffsets = [0, Math.PI * 0.25, Math.PI * 0.5, Math.PI * 0.75];
    const radiusScales = [0.65, 1.0, 1.4];
    const yPairs = [
      [mp.y, mp.y],
      [mp.y + ySpan, mp.y - ySpan],
      [mp.y - ySpan, mp.y + ySpan]
    ];

    for (let aIdx = 0; aIdx < angleOffsets.length; aIdx++) {
      const ang = baseAngle + angleOffsets[aIdx];
      for (let rIdx = 0; rIdx < radiusScales.length; rIdx++) {
        const scR = radiusScales[rIdx];
        for (let yIdx = 0; yIdx < yPairs.length; yIdx++) {
          const [y1T, y2T] = yPairs[yIdx];
          if (mode === 'boost') {
            const rVal = Math.max(minMicDist + 0.05, baseRadius * scR);
            candidateSeeds.push({ ang, r1: rVal, r2: rVal, y1: y1T, y2: y2T, p2: basePhase1 });
          } else {
            let r1T = Math.max(minMicDist1 + 0.05, baseRadius * scR);
            let r2T = r1T * (a2 / a1);
            if (r2T < minMicDist2) {
              const fix = minMicDist2 / r2T;
              r1T *= fix;
              r2T *= fix;
            }
            placeSeed(ang, r1T, r2T, y1T, y2T, 0);
            const actualR1 = mp.distanceTo(s1.position);
            const actualR2 = mp.distanceTo(s2.position);
            const pathPhaseDeg = (((actualR1 - actualR2) / lambda) * 360) % 360;
            const p2Cancel = Math.round((basePhase1 + pathPhaseDeg + 180 + 720) % 360);
            candidateSeeds.push({ ang, r1: r1T, r2: r2T, y1: y1T, y2: y2T, p2: p2Cancel });
          }
        }
      }
    }

    // 5. [2단계] 수치 미분 경사하강 + 패턴 축소(Pattern Shrink) 하이브리드 솔버
    const evaluateLoss = () => {
      const rms = PhysicsEngine.evaluateAnalyticalRMS(
        mp.x, mp.y, mp.z, roomMgr.speakers, roomMgr.obstacles, roomMgr.roomCorners, roomMgr.wallDefs
      );
      const sep = s1.position.distanceTo(s2.position);
      const sepPenalty = sep < minSepDist ? (minSepDist - sep) * 4.0 : 0;

      const d1 = s1.position.distanceTo(mp);
      const d2 = s2.position.distanceTo(mp);
      const micPenalty =
        (d1 < minMicDist1 ? (minMicDist1 - d1) * 12.0 : 0) +
        (d2 < minMicDist2 ? (minMicDist2 - d2) * 12.0 : 0);

      return (mode === 'boost' ? -rms : rms) + sepPenalty + micPenalty;
    };

    const eps = Math.max(0.01, minRoomDim * 0.005);
    const maxIters = 95;
    let bestResult = null;

    const targets = [
      { obj: s1.position, key: 'x', delta: eps, isPhase: false },
      { obj: s1.position, key: 'y', delta: eps, isPhase: false },
      { obj: s1.position, key: 'z', delta: eps, isPhase: false },
      { obj: s2.position, key: 'x', delta: eps, isPhase: false },
      { obj: s2.position, key: 'y', delta: eps, isPhase: false },
      { obj: s2.position, key: 'z', delta: eps, isPhase: false },
      { obj: s2.userData, key: 'phase', delta: 2.0, isPhase: true }
    ];

    for (let cIdx = 0; cIdx < candidateSeeds.length; cIdx++) {
      const seed = candidateSeeds[cIdx];
      placeSeed(seed.ang, seed.r1, seed.r2, seed.y1, seed.y2, seed.p2);
      let lr = Math.max(0.035, minRoomDim * 0.03);

      for (let step = 0; step < maxIters; step++) {
        const currentLoss = evaluateLoss();
        const grads = [];
        for (let t = 0; t < targets.length; t++) {
          const item = targets[t];
          const orig = item.obj[item.key];
          item.obj[item.key] = orig + item.delta;
          const lossPlus = evaluateLoss();
          item.obj[item.key] = orig;
          grads.push((lossPlus - currentLoss) / item.delta);
        }

        const backup = [s1.position.clone(), s2.position.clone(), s2.userData.phase];

        for (let t = 0; t < targets.length; t++) {
          const item = targets[t];
          const stepScale = item.isPhase ? lr * 45 : lr;
          const nextVal = item.obj[item.key] - stepScale * grads[t];
          item.obj[item.key] = item.isPhase
            ? ((nextVal % 360) + 360) % 360
            : nextVal;
        }
        enforceConstraints();

        if (evaluateLoss() > currentLoss) {
          s1.position.copy(backup[0]);
          s2.position.copy(backup[1]);
          s2.userData.phase = backup[2];

          // 기울기 스텝이 막힐 때 직접 축/위상 탐색(패턴 스텝)으로 국소 정체 탈출 시도
          let improved = false;
          const trialPosStep = Math.max(0.015, lr * 0.6);
          const trialPhaseStep = 12;
          for (let t = 0; t < targets.length && !improved; t++) {
            const item = targets[t];
            const baseVal = item.obj[item.key];
            const dVal = item.isPhase ? trialPhaseStep : trialPosStep;
            for (const dir of [-1, 1]) {
              const candVal = baseVal + dir * dVal;
              item.obj[item.key] = item.isPhase
                ? ((candVal % 360) + 360) % 360
                : candVal;
              enforceConstraints();
              if (evaluateLoss() < currentLoss - 1e-5) {
                improved = true;
                break;
              }
              item.obj[item.key] = baseVal;
              s1.position.copy(backup[0]);
              s2.position.copy(backup[1]);
              s2.userData.phase = backup[2];
            }
          }

          if (!improved) {
            lr *= 0.55;
          }
        }
        if (lr < 0.001) break;
      }

      s2.userData.phase = Math.round(s2.userData.phase) % 360;
      const finalLoss = evaluateLoss();
      if (!bestResult || finalLoss < bestResult.loss) {
        bestResult = {
          loss: finalLoss,
          s1Pos: s1.position.clone(),
          s2Pos: s2.position.clone(),
          phase2: s2.userData.phase
        };
      }
    }

    if (bestResult) {
      s1.position.copy(bestResult.s1Pos);
      s2.position.copy(bestResult.s2Pos);
      s2.userData.phase = bestResult.phase2;
    }

    if (selectedObject === s1 || selectedObject === s2) selectObject(selectedObject);

    // FDTD 파동 필드 리셋 후 600스텝 전파(워밍업: 반사파 형성 및 RMS 지수이동평균 수렴 확보)
    const fdtd = PhysicsEngine.fdtd;
    fdtd.resetFields();
    const wallProps = {};
    roomMgr.wallDefs.forEach(w => { wallProps[w.id] = { ref: w.ref, abs: w.abs }; });
    for (let wStep = 0; wStep < 600; wStep++) {
      state.time += FIXED_SIM_DT;
      fdtd.step(roomMgr.speakers, roomMgr.basePositions, wallProps, state.damping, state.time);
    }

    const r1 = mp.distanceTo(s1.position);
    const r2 = mp.distanceTo(s2.position);
    const label = mode === 'boost' ? '보강 간섭 최적화' : '상쇄 간섭 최적화';
    statusEl.innerHTML = `<strong style="color:#34d399;">[${label} 수렴 완료]</strong> Δr = <strong>${Math.abs(r1 - r2).toFixed(2)} m</strong>, 위상 <strong>${s2.userData.phase}°</strong> (동적 경계 경사하강법)`;
  }, 30);
}

// ==========================================
// 기본 UI 이벤트 연결
// ==========================================
bindSliderAndNumber('slider-global-ref', 'num-global-ref', (val) => {
  const ref = THREE.MathUtils.clamp(val, 0, 99) / 100;
  roomMgr.wallDefs.forEach(w => w.ref = ref);
  if (selectedObject && selectedObject.userData.type === 'wall') selectObject(selectedObject);
  else roomMgr.rebuildRoomGeometry(null);
});
bindSliderAndNumber('slider-speed', 'num-speed', (val) => {
  state.speed = Math.max(0, val);
});
bindSliderAndNumber('slider-damping', 'num-damping', (val) => {
  state.damping = THREE.MathUtils.clamp(val, 0, 20);
});

document.getElementById('btn-add-spk').addEventListener('click', () => {
  const spk = roomMgr.addSpeaker();
  selectObject(spk);
});
document.getElementById('btn-add-obs').addEventListener('click', () => {
  const obs = roomMgr.addObstacle();
  selectObject(obs);
});
document.getElementById('btn-reset-room').addEventListener('click', () => {
  while (roomMgr.obstacles.length > 0) roomMgr.removeObstacle(roomMgr.obstacles[0]);
  while (roomMgr.speakers.length > 0) roomMgr.removeSpeaker(roomMgr.speakers[0]);
  roomMgr.spkCounter = 1;
  roomMgr.obsCounter = 1;
  roomMgr.micMesh.position.set(0.0, 0.5, 0.0);
  deselectObject();
  roomMgr.initDefaultRoom(null);
});

document.getElementById('btn-opt-boost').addEventListener('click', () => runOptimization('boost'));
document.getElementById('btn-opt-cancel').addEventListener('click', () => runOptimization('cancel'));

// 방 전체 크기(X, Y, Z)를 한 번에 동일/개별 목표 길이로 맞추는 전체 공간 크기 조절 UI
(function initGlobalRoomSizeControl() {
  const resetBtn = document.getElementById('btn-reset-room');
  if (!resetBtn || !resetBtn.parentElement) return;

  const getRoomDims = () => {
    const c = roomMgr.roomCorners;
    if (!c || c.length < 8) return { x: 4, y: 3, z: 4 };
    const x = (c[0].distanceTo(c[1]) + c[3].distanceTo(c[2]) + c[4].distanceTo(c[5]) + c[7].distanceTo(c[6])) * 0.25;
    const y = (c[0].distanceTo(c[4]) + c[1].distanceTo(c[5]) + c[2].distanceTo(c[6]) + c[3].distanceTo(c[7])) * 0.25;
    const z = (c[0].distanceTo(c[3]) + c[1].distanceTo(c[2]) + c[4].distanceTo(c[7]) + c[5].distanceTo(c[6])) * 0.25;
    return {
      x: Math.max(0.1, Number(x.toFixed(2))),
      y: Math.max(0.1, Number(y.toFixed(2))),
      z: Math.max(0.1, Number(z.toFixed(2)))
    };
  };

  const applyRoomSize = (targetX, targetY, targetZ) => {
    const c = roomMgr.roomCorners;
    if (!c || c.length < 8) return;

    const nx = Math.max(0.1, Number(targetX) || 0.1);
    const ny = Math.max(0.1, Number(targetY) || 0.1);
    const nz = Math.max(0.1, Number(targetZ) || 0.1);

    const cur = getRoomDims();
    const sx = nx / Math.max(1e-5, cur.x);
    const sy = ny / Math.max(1e-5, cur.y);
    const sz = nz / Math.max(1e-5, cur.z);

    const center = new THREE.Vector3();
    for (let i = 0; i < 8; i++) center.add(c[i]);
    center.multiplyScalar(1 / 8);

    for (let i = 0; i < 8; i++) {
      c[i].x = center.x + (c[i].x - center.x) * sx;
      c[i].y = center.y + (c[i].y - center.y) * sy;
      c[i].z = center.z + (c[i].z - center.z) * sz;
    }

    roomMgr.rebuildRoomGeometry(selectedObject);

    if (selectedObject && selectedObject.userData.type === 'wall') {
      const wCenter = new THREE.Vector3();
      selectedObject.userData.wallDef.idx.forEach(idx => wCenter.add(roomMgr.roomCorners[idx]));
      wCenter.multiplyScalar(0.25);
      wallProxy.position.copy(wCenter);
      lastWallProxyPos.copy(wCenter);
    }
  };

  const dims0 = getRoomDims();
  const box = document.createElement('div');
  box.style.cssText = 'margin-top:8px; padding:8px; background:#0f172a; border:1px solid #334155; border-radius:6px;';
  box.innerHTML = `
    <div style="font-size:11.5px; font-weight:700; color:#38bdf8; margin-bottom:6px;">전체 방 크기 일괄 설정 (m)</div>
    <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:4px; margin-bottom:6px;">
      <label style="font-size:10.5px; color:#94a3b8; display:flex; flex-direction:column; gap:2px;">
        <span>가로 X</span>
        <input type="number" id="num-room-len-x" min="0.1" max="200" step="0.5" value="${dims0.x}" style="width:100%; box-sizing:border-box;" />
      </label>
      <label style="font-size:10.5px; color:#94a3b8; display:flex; flex-direction:column; gap:2px;">
        <span>높이 Y</span>
        <input type="number" id="num-room-len-y" min="0.1" max="200" step="0.5" value="${dims0.y}" style="width:100%; box-sizing:border-box;" />
      </label>
      <label style="font-size:10.5px; color:#94a3b8; display:flex; flex-direction:column; gap:2px;">
        <span>깊이 Z</span>
        <input type="number" id="num-room-len-z" min="0.1" max="200" step="0.5" value="${dims0.z}" style="width:100%; box-sizing:border-box;" />
      </label>
    </div>
    <div style="display:flex; gap:4px; align-items:center;">
      <input type="number" id="num-room-cube" min="0.1" max="200" step="0.5" value="${dims0.x}" placeholder="정육면체 크기" style="flex:1; min-width:0;" />
      <button type="button" id="btn-apply-room-cube" style="padding:5px 8px; font-size:11px; background:#0284c7; color:#fff; border:none; border-radius:4px; cursor:pointer; white-space:nowrap;">전체 동일 적용</button>
    </div>
  `;

  resetBtn.parentElement.insertBefore(box, resetBtn);

  const inpX = document.getElementById('num-room-len-x');
  const inpY = document.getElementById('num-room-len-y');
  const inpZ = document.getElementById('num-room-len-z');
  const inpCube = document.getElementById('num-room-cube');
  const btnCube = document.getElementById('btn-apply-room-cube');

  const syncFromXYZ = () => {
    applyRoomSize(inpX.value, inpY.value, inpZ.value);
  };

  inpX.addEventListener('change', syncFromXYZ);
  inpY.addEventListener('change', syncFromXYZ);
  inpZ.addEventListener('change', syncFromXYZ);

  const applyCubeSize = () => {
    const v = Math.max(0.1, Number(inpCube.value) || 0.1);
    inpX.value = v;
    inpY.value = v;
    inpZ.value = v;
    applyRoomSize(v, v, v);
  };

  btnCube.addEventListener('click', applyCubeSize);
  inpCube.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyCubeSize();
  });
})();

window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
});

// ==========================================
// 좌측 수식 대입 패널 접기 / 펼치기 토글
// ==========================================
(function initFormulaPanelToggle() {
  const contentEl = document.getElementById('formula-content');
  if (!contentEl || !contentEl.parentElement) return;

  const panelEl = contentEl.parentElement;
  const headerEl = panelEl.firstElementChild;
  if (!headerEl) return;

  headerEl.style.cursor = 'pointer';
  headerEl.style.userSelect = 'none';
  headerEl.title = '클릭하여 수식 패널 접기/펼치기';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.textContent = '접기 ▲';
  toggleBtn.style.cssText = 'margin-left:8px; padding:2px 7px; font-size:11px; border-radius:4px; border:1px solid #475569; background:#1e293b; color:#cbd5e1; cursor:pointer;';
  headerEl.appendChild(toggleBtn);

  let isCollapsed = false;
  const togglePanel = (e) => {
    e.stopPropagation();
    isCollapsed = !isCollapsed;
    contentEl.style.display = isCollapsed ? 'none' : '';
    toggleBtn.textContent = isCollapsed ? '펼치기 ▼' : '접기 ▲';
  };

  headerEl.addEventListener('click', togglePanel);
  toggleBtn.addEventListener('click', togglePanel);
})();

// ==========================================
// 벽면 시각적 투명도 토글 버튼 (물리 반사율 유지 & 시야 확보용)
// ==========================================
(function initWallOpacityToggle() {
  const resetBtn = document.getElementById('btn-reset-room');
  if (!resetBtn || !resetBtn.parentElement) return;

  const wallVisBtn = document.createElement('button');
  wallVisBtn.type = 'button';
  wallVisBtn.id = 'btn-toggle-wall-vis';
  wallVisBtn.textContent = '벽면 투명 보기: OFF';
  wallVisBtn.style.cssText = 'margin-top:6px; width:100%; background:#1e293b; border:1px solid #38bdf8; color:#38bdf8;';
  resetBtn.parentElement.appendChild(wallVisBtn);

  let isTransparentWall = false;

  const applyWallVisualOpacity = () => {
    roomMgr.wallMeshes.forEach(mesh => {
      if (!mesh.material) return;
      mesh.material.transparent = true;
      if (isTransparentWall) {
        mesh.material.opacity = 0.04; // 테두리 윤곽만 살짝 남기고 거의 완전 투명화
        mesh.material.depthWrite = false;
      } else {
        mesh.material.opacity = 0.24; // 기본 반투명 상태 복원
        mesh.material.depthWrite = false;
      }
      mesh.material.needsUpdate = true;
    });
  };

  // 벽면이 클릭되거나 재빌드될 때도 투명 상태가 풀리지 않도록 후킹
  const origRebuild = roomMgr.rebuildRoomGeometry.bind(roomMgr);
  roomMgr.rebuildRoomGeometry = function(sel) {
    origRebuild(sel);
    applyWallVisualOpacity();
  };

  wallVisBtn.addEventListener('click', () => {
    isTransparentWall = !isTransparentWall;
    wallVisBtn.textContent = isTransparentWall ? '벽면 투명 보기: ON' : '벽면 투명 보기: OFF';
    wallVisBtn.style.background = isTransparentWall ? '#0284c7' : '#1e293b';
    wallVisBtn.style.color = isTransparentWall ? '#ffffff' : '#38bdf8';
    applyWallVisualOpacity();
  });

  // 오른쪽 패널(#btn-reset-room과 같은 영역)에 밀·소 / 보강·상쇄 / 파장 보기 모드 전환 버튼 추가
  const modeBox = document.createElement('div');
  modeBox.style.cssText = 'margin-top:6px; display:flex; flex-direction:column; gap:4px; width:100%;';

  const baseBtnStyle = 'width:100%; box-sizing:border-box; white-space:nowrap; writing-mode:horizontal-tb; font-size:11.5px; padding:5px 6px; border-radius:4px; cursor:pointer;';

  const btnPressureMode = document.createElement('button');
  btnPressureMode.type = 'button';
  btnPressureMode.id = 'btn-mode-pressure';
  btnPressureMode.textContent = '밀·소 모드';
  btnPressureMode.style.cssText = `${baseBtnStyle} background:#0284c7; border:1px solid #38bdf8; color:#ffffff;`;

  const btnInterfMode = document.createElement('button');
  btnInterfMode.type = 'button';
  btnInterfMode.id = 'btn-mode-interference';
  btnInterfMode.textContent = '보강·상쇄 모드';
  btnInterfMode.style.cssText = `${baseBtnStyle} background:#1e293b; border:1px solid #475569; color:#cbd5e1;`;

  const btnWaveMode = document.createElement('button');
  btnWaveMode.type = 'button';
  btnWaveMode.id = 'btn-mode-wavelength';
  btnWaveMode.textContent = '파장 모드';
  btnWaveMode.style.cssText = `${baseBtnStyle} background:#1e293b; border:1px solid #475569; color:#cbd5e1;`;

  const btnPatternMode = document.createElement('button');
  btnPatternMode.type = 'button';
  btnPatternMode.id = 'btn-mode-interf-pattern';
  btnPatternMode.textContent = '간섭 무늬 모드';
  btnPatternMode.style.cssText = `${baseBtnStyle} background:#1e293b; border:1px solid #475569; color:#cbd5e1;`;

  const syncModeButtons = () => {
    const isPress = state.viewMode === 'pressure';
    const isInterf = state.viewMode === 'interference';
    const isWave = state.viewMode === 'wavelength';
    const isPattern = state.viewMode === 'interfPattern';

    btnPressureMode.style.background = isPress ? '#0284c7' : '#1e293b';
    btnPressureMode.style.borderColor = isPress ? '#38bdf8' : '#475569';
    btnPressureMode.style.color = isPress ? '#ffffff' : '#cbd5e1';

    btnInterfMode.style.background = isInterf ? '#dc2626' : '#1e293b';
    btnInterfMode.style.borderColor = isInterf ? '#f87171' : '#475569';
    btnInterfMode.style.color = isInterf ? '#ffffff' : '#cbd5e1';

    btnWaveMode.style.background = isWave ? '#7c3aed' : '#1e293b';
    btnWaveMode.style.borderColor = isWave ? '#a78bfa' : '#475569';
    btnWaveMode.style.color = isWave ? '#ffffff' : '#cbd5e1';

    btnPatternMode.style.background = isPattern ? '#0d9488' : '#1e293b';
    btnPatternMode.style.borderColor = isPattern ? '#5eead4' : '#475569';
    btnPatternMode.style.color = isPattern ? '#ffffff' : '#cbd5e1';
  };

  btnPressureMode.addEventListener('click', () => {
    state.viewMode = 'pressure';
    syncModeButtons();
  });

  btnInterfMode.addEventListener('click', () => {
    state.viewMode = 'interference';
    syncModeButtons();
  });

  btnWaveMode.addEventListener('click', () => {
    state.viewMode = 'wavelength';
    syncModeButtons();
  });

  btnPatternMode.addEventListener('click', () => {
    state.viewMode = 'interfPattern';
    syncModeButtons();
  });

  modeBox.appendChild(btnPressureMode);
  modeBox.appendChild(btnInterfMode);
  modeBox.appendChild(btnWaveMode);
  modeBox.appendChild(btnPatternMode);
  resetBtn.parentElement.appendChild(modeBox);
})();

// 실행 시작
roomMgr.initDefaultRoom(null);
const clock = new THREE.Clock();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  updateWASDQECamera(dt);
  orbit.update();
  updatePhysicsFrame(now || performance.now(), dt * state.speed);
  renderer.render(scene, camera);
}
animate(performance.now());