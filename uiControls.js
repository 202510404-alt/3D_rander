// ==========================================
// uiControls.js : 전역 슬라이더, 에디터 버튼, 방 크기 조절, 벽면 투명도·보기 모드 버튼
// ==========================================
function initUIControls() {
bindSliderAndNumber('slider-global-ref', 'num-global-ref', (val) => {
  const ref = THREE.MathUtils.clamp(val, 0, 99) / 100;
  roomMgr.wallDefs.forEach((w) => { w.ref = ref; });
  if (selectedObject && selectedObject.userData.type === 'wall') selectObject(selectedObject);
  else roomMgr.rebuildRoomGeometry(null);
});
bindSliderAndNumber('slider-speed', 'num-speed', (val) => {
  state.speed = Math.max(0, val);
});
bindSliderAndNumber('slider-sound-speed', 'num-sound-speed', (val) => {
  const c = THREE.MathUtils.clamp(Number(val) || 343.0, 50, 2000);
  state.soundSpeed = c;
  PhysicsEngine.SPEED_OF_SOUND = c;
  if (selectedObject && selectedObject.userData.type === 'speaker') {
    const lamEl = document.getElementById('inp-s-lam');
    const numLamEl = document.getElementById('num-s-lam');
    if (lamEl && numLamEl) {
      const lam = Number((c / (selectedObject.userData.freq || 180)).toFixed(3));
      lamEl.value = lam;
      numLamEl.value = lam;
    }
  }
});
bindSliderAndNumber('slider-damping', 'num-damping', (val) => {
  state.damping = THREE.MathUtils.clamp(val, 0, 20);
});

const btnReflFixed = document.getElementById('btn-refl-fixed');
const btnReflFree = document.getElementById('btn-refl-free');
const syncReflectionButtons = () => {
  const isFree = state.reflectionType === 'free';
  if (btnReflFixed) {
    btnReflFixed.style.background = !isFree ? '#0284c7' : '#1e293b';
    btnReflFixed.style.borderColor = !isFree ? '#38bdf8' : '#475569';
    btnReflFixed.style.color = !isFree ? '#ffffff' : '#cbd5e1';
  }
  if (btnReflFree) {
    btnReflFree.style.background = isFree ? '#059669' : '#1e293b';
    btnReflFree.style.borderColor = isFree ? '#34d399' : '#475569';
    btnReflFree.style.color = isFree ? '#ffffff' : '#cbd5e1';
  }
};
if (btnReflFixed) {
  btnReflFixed.addEventListener('click', () => {
    state.reflectionType = 'fixed';
    syncReflectionButtons();
    if (typeof lastSliceDraw !== 'undefined') lastSliceDraw = 0;
  });
}
if (btnReflFree) {
  btnReflFree.addEventListener('click', () => {
    state.reflectionType = 'free';
    syncReflectionButtons();
    if (typeof lastSliceDraw !== 'undefined') lastSliceDraw = 0;
  });
}
syncReflectionButtons();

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
      selectedObject.userData.wallDef.idx.forEach((idx) => wCenter.add(roomMgr.roomCorners[idx]));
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
    roomMgr.wallMeshes.forEach((mesh) => {
      if (!mesh.material) return;
      mesh.material.transparent = true;
      if (isTransparentWall) {
        mesh.material.opacity = 0.04;
        mesh.material.depthWrite = false;
      } else {
        mesh.material.opacity = 0.24;
        mesh.material.depthWrite = false;
      }
      mesh.material.needsUpdate = true;
    });
  };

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
}

window.addEventListener('DOMContentLoaded', initUIControls);