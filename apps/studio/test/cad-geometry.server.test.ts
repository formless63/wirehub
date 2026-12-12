import { describe, expect, it } from 'vitest';
import { geometryProblem } from '../server/cad-geometry.ts';
import { readManifest, type ManifestItem } from '../server/cad-publish.ts';

const stl = { role: 'stl', name: 'case.stl', sha256: '1'.repeat(64), bytes: 120 };
const step = { role: 'step', name: 'case.stp', sha256: '2'.repeat(64), bytes: 240 };
const data = new Map([[stl.sha256, Buffer.from('solid case\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 6 0\nendloop\nendfacet\nendsolid case')]]);
const side = { box: [0, -3, 10, 3], exit: [0, 0], edges: 'M0 -3H10V3H0Z', fills: [] } as const;
const profile = { units: 'mm', view: 'side', label: 'Case', views: { side } } as const;
const shell: ManifestItem = { kind: 'shell', label: 'Case', key: 'case', files: [stl], profile, profileModelSha256: stl.sha256 };
const fitContext = { design: 'sample', target: 'breakout:b', sha256: 'a'.repeat(64) };

describe('CAD geometry intake', () => {
  it('retains the legacy model preference and checks explicit selections in dry runs', () => {
    const { profileModelSha256: _hash, ...legacy } = shell;
    const both = { ...legacy, files: [stl, step] };
    expect(geometryProblem(legacy, data, true)).toMatch(/profileModelSha256/);
    expect(geometryProblem(both, new Map(), false)).toBeUndefined();
    expect(geometryProblem(both, data, true)).toMatch(/modelRole/);
    expect(geometryProblem({ ...both, modelRole: 'stl', profileModelSha256: step.sha256 }, data, true)).toMatch(/SHA-256/);
    expect(geometryProblem({ ...both, modelRole: 'stl', profileModelSha256: stl.sha256 }, data, true)).toBeUndefined();
    expect(geometryProblem({ ...shell, modelRole: 'glb' }, data, true)).toMatch(/glb/);
  });
  it('rejects mislabeled files, impossible scale and invalid anchors', () => {
    expect(geometryProblem({ ...shell, profileModelSha256: step.sha256, files: [{ ...step, name: 'case.obj' }] }, data, true)).toMatch(/step/);
    expect(geometryProblem({ ...shell, profileModelSha256: step.sha256, files: [step] }, new Map([[step.sha256, data.get(stl.sha256)!]]), true)).toMatch(/contents/);
    const check = (patch: object) => geometryProblem({ ...shell, profile: { ...profile, views: { side: { ...side, ...patch } } } }, data, true);
    expect(check({ box: [0, -3, 100, 3], edges: 'M0 -3H100V3H0Z' })).toMatch(/1:1/);
    expect(check({ exit: [20, 0] })).toMatch(/anchors/);
    expect(check({ cableDir: [0, 0] })).toMatch(/vector/);
    expect(check({ edges: 'M0 -3L10' })).toMatch(/coordinates/);
    expect(check({ edges: 'M0 -3H8V3H0Z' })).toMatch(/extents/);
    expect(geometryProblem({ ...shell, fitContext }, data, true)).toMatch(/shell/);
  });
  it.each(['mold', 'mould'])('accepts a %s profile for the matching slot', kind => {
    const parsed = readManifest({
      schema: 'wirehub.cad-publish/1', source: { system: 'cad', project: 'sample', revision: 'r1' },
      items: [{ ...shell, kind, [kind]: { body: 'outer' }, fitContext }],
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const item = parsed.manifest.items[0]!;
    expect(geometryProblem(item, data, true)).toBeUndefined();
    expect(geometryProblem({ ...item, fitContext: { ...fitContext, target: 'shell:m1' } }, data, true)).toMatch(/breakout or end/);
  });
});
