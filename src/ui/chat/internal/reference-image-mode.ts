const politePrefix = /^(?:(?:请|麻烦|帮我|替我)\s*)+/u;
const referencePrefix = /^(?:按(?:照)?|参考|参照|根据|照(?:着)?|依照)\s*(?:这(?:张|幅)(?:参考图|图像|图片|图)?|这些(?:参考图|图片|图)|上(?:面|一张)的?(?:参考图|图片|图)?|我(?:上传|粘贴|发)的(?:参考图|图像|图片|图)|参考图|图像|图片|图)[\s，,:：]*/u;
const creation = /^(?:建造|搭建|构建|创建|生成|做|搭|建|造)\s*(.+)$/su;
const readOnlyObject = /^(?:一)?(?:个|份|篇|次|段)?\s*(?:分析|评估|说明|总结|报告|对比|列表|清单|建议|描述|解读|讲解|布局分析|构图分析|尺寸估计)/u;
const feasibilityQuestion = /(?:吗|么|是否可行|行不行|可不可行)[\s?？。！!]*$/u;

/** Determines permission from the player's own words, before any image is sent or read by a model. */
export function modeForReferenceImage(input: string): 'analyze' | 'author' {
  const requested = input.normalize('NFKC').trim().replace(politePrefix, '').replace(referencePrefix, '').replace(politePrefix, '');
  const instruction = creation.exec(requested);
  const target = instruction?.[1].trim();
  return target && /[\p{L}\p{N}]/u.test(target) && !readOnlyObject.test(target) && !feasibilityQuestion.test(target)
    ? 'author' : 'analyze';
}
