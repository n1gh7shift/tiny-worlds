// Instanced drawing for WebGL 1 chips without it, such as the TSW-1060's Mali-450. three.js skips every
// InstancedMesh there. This stands in for ANGLE_instanced_arrays: it draws the copies one at a time,
// feeding each copy's matrix and colour as constant vertex attributes. Only for whole, float,
// divisor-1 attributes, which is all that three's InstancedMesh uses.
export function emulateInstancing(canvas) {
  const getContext = canvas.getContext;
  canvas.getContext = function (type, ...rest) {
    const gl = getContext.call(this, type, ...rest);
    if (gl && !gl.instancingEmulated && /^(experimental-)?webgl$/.test(type) && !gl.getExtension('ANGLE_instanced_arrays')) install(gl);
    return gl;
  };
}

function install(gl) {
  gl.instancingEmulated = true;
  const arrays = new WeakMap(); // buffer -> the array it was filled from, which three keeps up to date
  const main = [];              // attribute slots of the default vertex array: { data, size, offset, divisor }
  const byVao = new WeakMap();
  let slots = main, bound = null;
  const slot = (i) => slots[i] || (slots[i] = { data: null, size: 0, stride: 0, offset: 0, divisor: 0 });

  const { bindBuffer, bufferData, vertexAttribPointer, getExtension } = gl;
  gl.bindBuffer = function (target, buffer) {
    if (target === gl.ARRAY_BUFFER) bound = buffer;
    bindBuffer.call(gl, target, buffer);
  };
  gl.bufferData = function (target, data, usage) {
    if (target === gl.ARRAY_BUFFER && bound && data instanceof Float32Array) arrays.set(bound, data);
    bufferData.call(gl, target, data, usage);
  };
  gl.vertexAttribPointer = function (i, size, type, normalized, stride, offset) {
    const s = slot(i);
    s.data = (bound && arrays.get(bound)) || null; s.size = size; s.stride = stride / 4 || size; s.offset = offset / 4;
    vertexAttribPointer.call(gl, i, size, type, normalized, stride, offset);
  };

  const each = []; // the per-copy attributes of the draw in hand
  function drawCopies(count, draw) {
    each.length = 0;
    for (let i = 0; i < slots.length; i++) if (slots[i] && slots[i].divisor && slots[i].data) { each.push(i); gl.disableVertexAttribArray(i); }
    for (let n = 0; n < count; n++) {
      let size = 0; // copies hidden by scaling them to nothing needn't be drawn
      for (let k = 0; k < each.length; k++) {
        const i = each[k], { data: d, size: w, stride, offset } = slots[i], o = offset + n * stride;
        if (w === 4) { gl.vertexAttrib4f(i, d[o], d[o + 1], d[o + 2], d[o + 3]); size += Math.abs(d[o]) + Math.abs(d[o + 1]) + Math.abs(d[o + 2]); }
        else gl.vertexAttrib3f(i, d[o], d[o + 1], d[o + 2]);
        if (w === 4 && offset === 12) size -= Math.abs(d[o]) + Math.abs(d[o + 1]) + Math.abs(d[o + 2]); // the position column says nothing about size
      }
      if (size > 1e-6) draw();
    }
    for (let k = 0; k < each.length; k++) gl.enableVertexAttribArray(each[k]);
  }
  const instancing = {
    vertexAttribDivisorANGLE: (i, divisor) => { slot(i).divisor = divisor; },
    drawArraysInstancedANGLE: (mode, first, n, count) => drawCopies(count, () => gl.drawArrays(mode, first, n)),
    drawElementsInstancedANGLE: (mode, n, type, offset, count) => drawCopies(count, () => gl.drawElements(mode, n, type, offset)),
  };

  // Attribute slots belong to the vertex array object in use, so follow it.
  let vaos = null;
  function followVaos(real) {
    if (vaos || !real) return vaos;
    vaos = {
      VERTEX_ARRAY_BINDING_OES: real.VERTEX_ARRAY_BINDING_OES,
      createVertexArrayOES: () => real.createVertexArrayOES(),
      deleteVertexArrayOES: (v) => real.deleteVertexArrayOES(v),
      isVertexArrayOES: (v) => real.isVertexArrayOES(v),
      bindVertexArrayOES: (v) => {
        real.bindVertexArrayOES(v);
        if (!v) { slots = main; return; }
        slots = byVao.get(v);
        if (!slots) byVao.set(v, slots = []);
      },
    };
    return vaos;
  }
  gl.getExtension = function (name) {
    if (name === 'ANGLE_instanced_arrays') return instancing;
    const real = getExtension.call(gl, name);
    return name === 'OES_vertex_array_object' ? followVaos(real) : real;
  };
}
