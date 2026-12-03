import type { HelpCaseDetail } from '../../../contracts/services/help.ts';

const source = Object.freeze({ label: 'elsewhere-voxel 原创白盒设计', path: 'src/command/planner/help/examples.ts', revision: 'candidate-1' });

const sketches = [
  {
    id: 'twin-pier-canopy', title: '双柱雨棚', summary: '用两根立柱托住顶板，保留一条直通过道。',
    tags: ['廊柱', '立柱', '顶板', '雨棚', '入口', '走廊', '过道', '可达', 'column', 'canopy', 'entrance'],
    design: [
      '示例以 0.25 米为一格，起点为 (0, 0, 0)。X 表示左右，Y 向上，Z 为进深。',
      '两根柱分别占 X [0,2) 和 [12,14)，Y [0,10)，Z [0,3)。顶板占 X [0,14)，Y [10,12)，Z [0,10)。',
      '顶板在计划中依赖两个柱部件。中间留空，避免用整块盒覆盖通道。通行与落脚需在自己的世界实测。',
    ],
  },
  {
    id: 'offset-court-screens', title: '错位庭院隔墙', summary: '两段错位的矮墙围出缓冲区，用缺口给行走留出转角。',
    tags: ['庭院', '隔墙', '围合', '墙体', '墙', '门洞', '转角', 'courtyard', 'wall', 'clearance'],
    design: [
      '较长的墙从场地左前延伸，另一段短墙放到右后方。两段墙各占一个半开盒，均留出独立部件 ID。',
      '从入口看去，两墙在视图上错开。通道由两个盒子之间的空地形成，旧地形不会因此被挖掉。',
      '先在空地校验转弯空间，再按角色体型调整间距。示例的检索标签和几何描述不代表场景已通过碰撞验收。',
    ],
  },
  {
    id: 'two-level-landing', title: '两级平台过渡', summary: '用两个不同高度的原件组合出带落脚面的小平台。',
    tags: ['平台', '台阶', '楼梯', '高差', '落脚', '可达', 'stairs', 'elevation', 'landing'],
    design: [
      '沿 Z 分两段，前平台只抬高一格，后平台抬高两格。两个矩形体以相邻边接触，不重叠写体素。',
      '给两段设不同部件 ID，后续修改高差时可以定位受影响的原件。对齐边界时注意最大坐标属于下一段。',
      '由普通行走入口验证升降和转身，必要时加宽落脚面或进一步减小高差。',
    ],
  },
];

export const structureExamples: readonly HelpCaseDetail[] = Object.freeze(sketches.map(sketch => Object.freeze({
  ...sketch, tags: Object.freeze(sketch.tags), design: Object.freeze(sketch.design), reviewStatus: 'candidate' as const, source,
})));
