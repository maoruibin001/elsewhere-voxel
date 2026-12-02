import { definePack, definePackageId } from '@forgeax/engine/pack/source';
import { model, sel } from '@forgeax/engine/modeling';

export default definePack({
  schemaVersion: '2.0.0',
  packageId: definePackageId('01900000-0000-7000-8000-00000000e152'),
  parameters: [{ name: 'openWidth', type: 'f32', default: 1.25, minimum: 0.8, maximum: 2 }],
  build({ values }) {
    const width = Number(values.openWidth);
    const postWidth = (3.5 - width) / 2;
    const mesh = model();
    mesh.box({ size: [postWidth, 2.35, 0.25], center: [-(postWidth + width) / 2, 1.175, 0], tag: 'left', material: 'walls' });
    mesh.box({ size: [postWidth, 2.35, 0.25], center: [(postWidth + width) / 2, 1.175, 0], tag: 'right', material: 'walls' });
    mesh.box({ size: [width, 0.35, 0.25], center: [0, 2.175, 0], tag: 'lintel', material: 'lintel' });
    mesh.layer(sel.tag('left').and(sel.facing('+z', 10)).one(), { offset: 0.035, thickness: 0.01, label: 'trim' });
    mesh.uv.project({ mode: 'box', scale: 1 });
    return mesh.finish({ key: 'doorway' });
  }
});
