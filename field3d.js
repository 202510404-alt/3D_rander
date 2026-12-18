// ==========================================
// field3d.js : 3D 간섭 무늬(interfField3D) 및 파장·간섭(waveField3D) 시각화 레이어
// ==========================================
function buildWallPlanes(roomCorners, wallDefs, speakers) {
  const planes = [];
  if (!roomCorners || roomCorners.length < 8 || !wallDefs) return planes;

  const refPt = new THREE.Vector3(0, 0, 0);
  for (let i = 0; i < 8; i++) refPt.add(roomCorners[i]);
  refPt.multiplyScalar(1 / 8);

  const edge1 = new THREE.Vector3();
  const edge2 = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const toRef = new THREE.Vector3();

  for (let w = 0; w < wallDefs.length; w++) {
    const wDef = wallDefs[w];
    const p0 = roomCorners[wDef.idx[0]];
    const p1 = roomCorners[wDef.idx[1]];
    const p2 = roomCorners[wDef.idx[2]];
    edge1.subVectors(p1, p0);
    edge2.subVectors(p2, p0);
    normal.crossVectors(edge1, edge2);
    if (normal.lengthSq() === 0) continue;
    normal.normalize();
    toRef.subVectors(refPt, p0);
    if (normal.dot(toRef) < 0) normal.negate();

    planes.push({
      point: p0,
      normal: normal.clone(),
      ref: wDef.ref || 0,
      abs: wDef.abs || 0
    });
  }
  return planes;
}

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
  let addedToScene = false;
  function ensureAdded() {
    if (!addedToScene && typeof scene !== 'undefined') {
      scene.add(points);
      addedToScene = true;
    }
  }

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
    ensureAdded();
    if (!enabled || !speakers || speakers.length === 0 || !roomCorners || roomCorners.length < 8) {
      points.visible = false;
      return;
    }

    const planes = buildWallPlanes(roomCorners, wallDefs, speakers);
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
        const reflPhaseShift = (typeof state !== 'undefined' && state.reflectionType === 'free') ? 0 : Math.PI;
        sources.push({
          x: mir.x, y: mir.y, z: mir.z,
          freq, phaseRad: phaseRad + reflPhaseShift, amp,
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

function sampleCrossSectionGrid(planeAxis, coordVal, metricMode, simTime, speed, dampingRatio, speakers, roomCorners, wallDefs) {
  if (!speakers || speakers.length === 0 || !roomCorners || roomCorners.length < 8) {
    return null;
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < 8; i++) {
    const c = roomCorners[i];
    if (c.x < minX) minX = c.x; if (c.y < minY) minY = c.y; if (c.z < minZ) minZ = c.z;
    if (c.x > maxX) maxX = c.x; if (c.y > maxY) maxY = c.y; if (c.z > maxZ) maxZ = c.z;
  }

  const reflPhaseShift = (typeof state !== 'undefined' && state.reflectionType === 'free') ? 0 : Math.PI;
  const planes = buildWallPlanes(roomCorners, wallDefs, speakers);
  const sources = (() => {
    const arr = [];
    for (let s = 0; s < speakers.length; s++) {
      const spk = speakers[s];
      const freq = spk.userData.freq || 180;
      const phaseRad = ((spk.userData.phase || 0) * Math.PI) / 180;
      const amp = spk.userData.amp !== undefined ? spk.userData.amp : 1.0;
      arr.push({ x: spk.position.x, y: spk.position.y, z: spk.position.z, freq, phaseRad, amp, isReflected: false, reflGain: 1 });
      for (let p = 0; p < planes.length; p++) {
        const pl = planes[p];
        if (pl.ref === 0) continue;
        const signedDist = new THREE.Vector3().subVectors(spk.position, pl.point).dot(pl.normal);
        if (signedDist <= 0) continue;
        const mir = spk.position.clone().addScaledVector(pl.normal, -2 * signedDist);
        const trans = Math.max(0, 1 - pl.ref - pl.abs);
        arr.push({
          x: mir.x, y: mir.y, z: mir.z,
          freq, phaseRad: phaseRad + reflPhaseShift, amp,
          isReflected: true,
          reflGain: pl.ref * Math.max(0, 1 - pl.abs) * (1 - trans)
        });
      }
    }
    return arr;
  })();

  const res = 64;
  let uMin, uMax, vMin, vMax, uLabel, vLabel;
  if (planeAxis === 'xy') {
    uMin = minX; uMax = maxX; vMin = minY; vMax = maxY; uLabel = 'X (m)'; vLabel = 'Y (m)';
  } else if (planeAxis === 'xz') {
    uMin = minX; uMax = maxX; vMin = minZ; vMax = maxZ; uLabel = 'X (m)'; vLabel = 'Z (m)';
  } else {
    uMin = minY; uMax = maxY; vMin = minZ; vMax = maxZ; uLabel = 'Y (m)'; vLabel = 'Z (m)';
  }

  const clampedCoord =
    planeAxis === 'xy' ? Math.max(minZ, Math.min(maxZ, coordVal)) :
    planeAxis === 'xz' ? Math.max(minY, Math.min(maxY, coordVal)) :
    Math.max(minX, Math.min(maxX, coordVal));

  const values = new Float32Array(res * res);
  const tPhase = simTime * speed;
  const gamma = Math.max(0, dampingRatio);

  for (let iv = 0; iv < res; iv++) {
    const v = vMin + (iv / (res - 1)) * (vMax - vMin);
    for (let iu = 0; iu < res; iu++) {
      const u = uMin + (iu / (res - 1)) * (uMax - uMin);
      const x = planeAxis === 'xy' ? u : (planeAxis === 'xz' ? u : clampedCoord);
      const y = planeAxis === 'xy' ? v : (planeAxis === 'xz' ? clampedCoord : u);
      const z = planeAxis === 'xy' ? clampedCoord : (planeAxis === 'xz' ? v : v);

      let re = 0, im = 0, sumWave = 0, maxWave = 0;
      for (let s = 0; s < sources.length; s++) {
        const src = sources[s];
        const r = Math.hypot(x - src.x, y - src.y, z - src.z);
        const k = (2 * Math.PI * src.freq) / PhysicsEngine.SPEED_OF_SOUND;
        const mag = src.amp * src.reflGain * (PhysicsEngine.GRID_SPACING / Math.max(PhysicsEngine.GRID_SPACING, r)) * Math.exp(-gamma * r * 0.08);
        const theta = k * r - k * PhysicsEngine.SPEED_OF_SOUND * tPhase + src.phaseRad;
        re += mag * Math.cos(theta);
        im += mag * Math.sin(theta);
        sumWave += mag * Math.cos(theta);
        maxWave += mag;
      }

      const idx = iv * res + iu;
      if (metricMode === 'interf') {
        values[idx] = maxWave > 0 ? Math.min(1.5, Math.hypot(re, im) / maxWave) : 0;
      } else {
        values[idx] = maxWave > 0 ? Math.max(-1, Math.min(1, sumWave / maxWave)) : 0;
      }
    }
  }

  return {
    res,
    values,
    uMin, uMax, vMin, vMax,
    uLabel, vLabel,
    clampedCoord,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ }
  };
}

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
  let addedToScene = false;
  function ensureAdded() {
    if (!addedToScene && typeof scene !== 'undefined') {
      scene.add(points);
      addedToScene = true;
    }
  }

  let posArr = new Float32Array(0);
  let colArr = new Float32Array(0);
  const toSpkTmp = new THREE.Vector3();
  const ptTmp = new THREE.Vector3();

  function buildSources(speakers, planes) {
    const sources = [];
    if (!speakers || speakers.length === 0) return sources;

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
          phaseRad: phaseRad + ((typeof state !== 'undefined' && state.reflectionType === 'free') ? 0 : Math.PI),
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
    ensureAdded();
    if (!enabled || !speakers || speakers.length === 0 || !roomCorners || roomCorners.length < 8) {
      points.visible = false;
      return;
    }

    const planes = buildWallPlanes(roomCorners, wallDefs, speakers);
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