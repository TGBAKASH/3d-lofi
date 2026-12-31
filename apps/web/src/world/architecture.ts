import { BufferGeometry, Group, InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from "three";

type Options = { exclude?: (node: Object3D) => boolean };

/**
 * The district exports already contain one mesh per material. Keep their
 * existing indices, UVs and material groups, leaving the loader cache alone.
 * Work in model space, including the root transform but excluding its parents.
 */
export function buildArchitecture(scene: Object3D, options: Options = {}) {
  const object = new Group();
  function visit(node: Object3D, parent: Object3D) {
    if (!node.visible || options.exclude?.(node)) return;
    const copy = node.clone(false);
    parent.add(copy);
    for (const child of node.children) visit(child, copy);
  }
  visit(scene, object);
  return { object, dispose() { /* All geometry and materials belong to the GLB cache. */ } };
}

// Three's per-instance normal transform supports nonuniform scales, but
// reflections reverse winding and shear requires a full normal matrix.
function canInstance(matrix: Matrix4) {
  if (matrix.determinant() <= 0) return false;
  const x = new Vector3().setFromMatrixColumn(matrix, 0).normalize();
  const y = new Vector3().setFromMatrixColumn(matrix, 1).normalize();
  const z = new Vector3().setFromMatrixColumn(matrix, 2).normalize();
  return Math.max(Math.abs(x.dot(y)), Math.abs(x.dot(z)), Math.abs(y.dot(z))) < 1e-6;
}

/** One draw per source material group, with bounds covering the entire set. */
export function buildInstances(scene: Object3D, placements: readonly Matrix4[]) {
  const object = new Group();
  const batches: InstancedMesh[] = [];
  const { object: model } = buildArchitecture(scene);
  model.updateMatrixWorld(true);
  model.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const transforms: Matrix4[] = [];
    for (const placement of placements) {
      const matrix = new Matrix4().multiplyMatrices(placement, node.matrixWorld);
      if (canInstance(matrix)) {
        transforms.push(matrix);
      } else {
        const copy = node.clone(false);
        copy.matrixAutoUpdate = false;
        copy.matrix.copy(matrix);
        object.add(copy);
      }
    }
    if (!transforms.length) return;
    const batch = new InstancedMesh(node.geometry, node.material, transforms.length);
    batch.name = node.name;
    batch.castShadow = node.castShadow;
    batch.receiveShadow = node.receiveShadow;
    batch.renderOrder = node.renderOrder;
    batch.layers.mask = node.layers.mask;
    transforms.forEach((matrix, i) => batch.setMatrixAt(i, matrix));
    // Both methods normally initialize missing geometry bounds in-place.
    // Use a temporary shallow geometry for sources without precomputed bounds.
    const source = node.geometry;
    if (!source.boundingBox || !source.boundingSphere) {
      batch.geometry = new BufferGeometry().setAttribute("position", source.getAttribute("position"));
    }
    batch.computeBoundingBox();
    batch.computeBoundingSphere();
    batch.geometry = source;
    object.add(batch);
    batches.push(batch);
  });
  return { object, dispose: () => { for (const batch of batches) batch.dispose(); } };
}
