// ==========================================
// room.js : 비직교 공간 벽면, 동적 밀도 입자 격자, 개별 음원/장애물/마이크 관리
// ==========================================
class RoomManager {
  constructor(scene) {
    this.scene = scene;
    this.roomCorners = [];
    this.wallDefs = [
      { id: 'left',  name: '왼쪽 벽면 (Left)',   idx: [0, 3, 7, 4], ref: 0.80, abs: 0.15, scaleW: 1, scaleH: 1 },
      { id: 'right', name: '오른쪽 벽면 (Right)', idx: [2, 1, 5, 6], ref: 0.80, abs: 0.15, scaleW: 1, scaleH: 1 },
      { id: 'back',  name: '뒷벽면 (Back)',     idx: [1, 0, 4, 5], ref: 0.80, abs: 0.15, scaleW: 1, scaleH: 1 },
      { id: 'front', name: '앞벽면 (Front)',    idx: [3, 2, 6, 7], ref: 0.80, abs: 0.15, scaleW: 1, scaleH: 1 },
      { id: 'floor', name: '바닥면 (Floor)',    idx: [3, 0, 1, 2], ref: 0.80, abs: 0.15, scaleW: 1, scaleH: 1 },
      { id: 'ceil',  name: '천장면 (Ceiling)',  idx: [4, 7, 6, 5], ref: 0.80, abs: 0.15, scaleW: 1, scaleH: 1 }
    ];

    this.wallMeshes = [];
    this.wallGroup = new THREE.Group();
    this.scene.add(this.wallGroup);

    this.selectableObjects = [];
    this.speakers = [];
    this.obstacles = [];
    this.spkCounter = 1;
    this.obsCounter = 1;

    // 시작 시 기본 배치되는 청취 마이크(측정 프로브) 1개 (1m 공간 기준 0.10m 큐브, 중앙 0.5m 배치)
    const micGeo = new THREE.BoxGeometry(0.10, 0.10, 0.10);
    this.micMesh = new THREE.Mesh(
      micGeo,
      new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x059669 })
    );
    this.micMesh.position.set(0.0, 0.5, 0.0);
    this.micMesh.userData = { type: 'mic', name: '청취 마이크 (측정 프로브)' };
    this.scene.add(this.micMesh);
    this.selectableObjects.push(this.micMesh);

    // 동적 3D 입자 그리드 버퍼 (1m 기준 해상도)
    this.NX = 8;
    this.NY = 8;
    this.NZ = 8;
    this.TOTAL = 0;
    this.basePositions = null;
    this.positions = null;
    this.colors = null;

    this.pointGeo = new THREE.BufferGeometry();
    const pointMat = new THREE.PointsMaterial({ size: 0.035, vertexColors: true });
    this.pointCloud = new THREE.Points(this.pointGeo, pointMat);
    this.scene.add(this.pointCloud);
  }

  initDefaultRoom(selectedObject) {
    // 1.0 단위 = 1m 기준 1m × 1m × 1m 정육면체(y: 0 ~ 1m, x/z: -0.5m ~ +0.5m)
    const W = 1, H = 1, D = 1;
    this.roomCorners = [
      new THREE.Vector3(-W / 2, 0, -D / 2),
      new THREE.Vector3( W / 2, 0, -D / 2),
      new THREE.Vector3( W / 2, 0,  D / 2),
      new THREE.Vector3(-W / 2, 0,  D / 2),
      new THREE.Vector3(-W / 2, H, -D / 2),
      new THREE.Vector3( W / 2, H, -D / 2),
      new THREE.Vector3( W / 2, H,  D / 2),
      new THREE.Vector3(-W / 2, H,  D / 2)
    ];
    this.wallDefs.forEach(w => { w.ref = 0.80; w.abs = 0.15; w.scaleW = 1; w.scaleH = 1; });
    this.rebuildRoomGeometry(selectedObject);
  }

  rebuildRoomGeometry(selectedObject) {
    this.wallGroup.clear();
    this.wallMeshes.length = 0;

    // 외곽선
    const linePts = [];
    const edges = [[0,1],[1,2],[2,3],[3,0], [4,5],[5,6],[6,7],[7,4], [0,4],[1,5],[2,6],[3,7]];
    edges.forEach(([a, b]) => {
      linePts.push(this.roomCorners[a].clone(), this.roomCorners[b].clone());
    });
    const edgeGeo = new THREE.BufferGeometry().setFromPoints(linePts);
    const roomWireframe = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: 0x94a3b8 }));
    this.wallGroup.add(roomWireframe);

    // 6개 회색 벽면 (반사율 0%에서도 최소 불투명도 0.28 보장)
    this.wallDefs.forEach((wDef) => {
      const p0 = this.roomCorners[wDef.idx[0]];
      const p1 = this.roomCorners[wDef.idx[1]];
      const p2 = this.roomCorners[wDef.idx[2]];
      const p3 = this.roomCorners[wDef.idx[3]];

      const geo = new THREE.BufferGeometry();
      const verts = new Float32Array([
        p0.x, p0.y, p0.z,  p1.x, p1.y, p1.z,  p2.x, p2.y, p2.z,
        p0.x, p0.y, p0.z,  p2.x, p2.y, p2.z,  p3.x, p3.y, p3.z
      ]);
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.computeVertexNormals();

      const isSelected = selectedObject && selectedObject.userData.wallDef === wDef;
      const minOpacity = 0.28;
      const computedOpacity = Math.max(minOpacity, minOpacity + wDef.ref * 0.35);

      const mat = new THREE.MeshStandardMaterial({
        color: isSelected ? 0x38bdf8 : 0x475569,
        roughness: 0.85 - wDef.ref * 0.5,
        metalness: 0.1 + wDef.ref * 0.3,
        transparent: true,
        opacity: isSelected ? 0.62 : computedOpacity,
        side: THREE.FrontSide,
        depthWrite: false
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData = { type: 'wall', wallDef: wDef };
      this.wallGroup.add(mesh);
      this.wallMeshes.push(mesh);
    });

    this.rebuildDynamicParticleGrid();
  }

  // 변형된 방의 실제 모서리 길이를 측정하여 일정한 입자 간격(약 0.27m)을 유지하도록 입자 수 동적 증감
  rebuildDynamicParticleGrid() {
    const c = this.roomCorners;
    const avgLenX = (
      c[0].distanceTo(c[1]) + c[3].distanceTo(c[2]) +
      c[4].distanceTo(c[5]) + c[7].distanceTo(c[6])
    ) * 0.25;
    const avgLenY = (
      c[0].distanceTo(c[4]) + c[1].distanceTo(c[5]) +
      c[2].distanceTo(c[6]) + c[3].distanceTo(c[7])
    ) * 0.25;
    const avgLenZ = (
      c[0].distanceTo(c[3]) + c[1].distanceTo(c[2]) +
      c[4].distanceTo(c[7]) + c[5].distanceTo(c[6])
    ) * 0.25;

    const spacing = PhysicsEngine.GRID_SPACING; // 1m 기준 격자 간격 (0.27 m)
    let nx = Math.max(6, Math.round(avgLenX / spacing));
    let ny = Math.max(4, Math.round(avgLenY / spacing));
    let nz = Math.max(6, Math.round(avgLenZ / spacing));

    // 과도한 공간 확장 시 프레임 방어를 위한 상한선(11,000개) 비율 축소
    const MAX_PARTICLES = 1111000;
    if (nx * ny * nz > MAX_PARTICLES) {
      const scale = Math.cbrt(MAX_PARTICLES / (nx * ny * nz));
      nx = Math.max(6, Math.floor(nx * scale));
      ny = Math.max(4, Math.floor(ny * scale));
      nz = Math.max(6, Math.floor(nz * scale));
    }

    const newTotal = nx * ny * nz;
    if (newTotal !== this.TOTAL) {
      this.NX = nx;
      this.NY = ny;
      this.NZ = nz;
      this.TOTAL = newTotal;
      this.basePositions = new Float32Array(this.TOTAL * 3);
      this.positions = new Float32Array(this.TOTAL * 3);
      this.colors = new Float32Array(this.TOTAL * 3);
      this.pointGeo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
      this.pointGeo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    }

    let ptr = 0;
    const c00 = new THREE.Vector3(), c10 = new THREE.Vector3();
    const c01 = new THREE.Vector3(), c11 = new THREE.Vector3();
    const c0 = new THREE.Vector3(), c1 = new THREE.Vector3(), p = new THREE.Vector3();

    for (let ix = 0; ix < this.NX; ix++) {
      const u = 0.03 + (ix / (this.NX - 1)) * 0.94;
      for (let iy = 0; iy < this.NY; iy++) {
        const v = 0.04 + (iy / (this.NY - 1)) * 0.92;
        for (let iz = 0; iz < this.NZ; iz++) {
          const w = 0.03 + (iz / (this.NZ - 1)) * 0.94;

          c00.lerpVectors(c[0], c[1], u);
          c10.lerpVectors(c[3], c[2], u);
          c01.lerpVectors(c[4], c[5], u);
          c11.lerpVectors(c[7], c[6], u);

          c0.lerpVectors(c00, c10, w);
          c1.lerpVectors(c01, c11, w);
          p.lerpVectors(c0, c1, v);

          this.basePositions[ptr * 3] = p.x;
          this.basePositions[ptr * 3 + 1] = p.y;
          this.basePositions[ptr * 3 + 2] = p.z;
          ptr++;
        }
      }
    }

    PhysicsEngine.fdtd.resize(this.NX, this.NY, this.NZ);

    const hudCount = document.getElementById('hud-particles');
    if (hudCount) hudCount.textContent = this.TOTAL.toLocaleString();
  }

  addSpeaker() {
    const idx = this.spkCounter++;
    const palette = [
      { c: 0x38bdf8, e: 0x0284c7, hex: '#38bdf8' },
      { c: 0xfacc15, e: 0xca8a04, hex: '#facc15' },
      { c: 0xc084fc, e: 0x9333ea, hex: '#c084fc' },
      { c: 0xfb923c, e: 0xea580c, hex: '#fb923c' }
    ];
    const theme = palette[(idx - 1) % palette.length];
    const spkGeo = new THREE.SphereGeometry(0.055, 24, 24);
    const mesh = new THREE.Mesh(
      spkGeo,
      new THREE.MeshStandardMaterial({ color: theme.c, emissive: theme.e })
    );

    // 1m 정육면체 내부(-0.5m ~ +0.5m)에 들어오도록 초기 좌표 배치
    const offsetX = idx % 2 === 1 ? -0.32 : 0.32;
    mesh.position.set(offsetX, 0.5, -0.20 + ((idx - 1) % 3) * 0.15);
    mesh.userData = {
      type: 'speaker',
      id: idx,
      name: `음원 스피커 #${idx}`,
      colorHex: theme.hex,
      freq: 180,   // 개별 진동수 (Hz)
      phase: 0,    // 개별 초기 위상 (°)
      amp: 1.0     // 개별 진폭 배율
    };

    this.scene.add(mesh);
    this.speakers.push(mesh);
    this.selectableObjects.push(mesh);
    return mesh;
  }

  removeSpeaker(mesh) {
    this.scene.remove(mesh);
    const idx = this.speakers.indexOf(mesh);
    if (idx > -1) this.speakers.splice(idx, 1);
    const sIdx = this.selectableObjects.indexOf(mesh);
    if (sIdx > -1) this.selectableObjects.splice(sIdx, 1);
  }

  addObstacle() {
    const idx = this.obsCounter++;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      transparent: true,
      opacity: 0.78,
      roughness: 0.4
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, 0.5, -0.15);
    mesh.scale.set(0.12, 0.6, 0.45);
    mesh.userData = {
      type: 'obstacle',
      id: idx,
      name: `사각형 장애물 #${idx}`,
      ref: 0.85,
      abs: 0.15
    };

    this.scene.add(mesh);
    this.obstacles.push(mesh);
    this.selectableObjects.push(mesh);
    return mesh;
  }

  removeObstacle(mesh) {
    this.scene.remove(mesh);
    const idx = this.obstacles.indexOf(mesh);
    if (idx > -1) this.obstacles.splice(idx, 1);
    const sIdx = this.selectableObjects.indexOf(mesh);
    if (sIdx > -1) this.selectableObjects.splice(sIdx, 1);
  }
}