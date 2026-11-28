// One registry for model → official background, integrity baseline and PDF
// overlay signature geometry. The declarative generator and HTML print previews
// consume the same asset paths; their own raster geometry lives with their
// renderers (the print views are static A4 HTML, not PDF overlays).

export const MODEL_ASSETS={
  wallonia:{
    src:'assets/wa-attestation-bg.pdf',
    hash:'wa-attestation-bg.pdf',
    // The declarative generator copies the official reference pages 5–9 from
    // this cleaned blank model.
    reference:'assets/wa-attestation-blank.pdf',
    referenceHash:'wa-attestation-blank.pdf',
  },
  'fl-verbranding':{src:'assets/fl-model-verbrandingsattest.pdf',hash:'fl-model-verbrandingsattest.pdf'},
  'fl-keuring':{src:'assets/fl-model-keuringsrapport.pdf',hash:'fl-model-keuringsrapport.pdf'},
  'fl-reiniging':{src:'assets/fl-model-reinigingsattest.pdf',hash:'fl-model-reinigingsattest.pdf'},
  'br-solid':{src:'assets/br-solid-fuel-model.pdf',hash:'br-solid-fuel-model.pdf'},
  // Distinct ≥1 MW form; the `< 1 MW` landscape page in br-solid is NOT this.
  'br-1mw':{src:'assets/br-1mw-annex.pdf',hash:'br-1mw-annex.pdf'},
};

// PDF points, origin top-left. The signature sits above the printed line and
// remains marked À VALIDER in docs/field-matrix.md.
export const SIGNATURE_BOX={
  'br-solid':{page:0,x:54,y:681,w:180,h:17},
  wallonia:{page:3,x:60,y:258,w:220,h:42},
  'fl-verbranding':{page:0,x:29,y:721,w:180,h:40},
  'fl-keuring':{page:0,x:25,y:705,w:180,h:32},
  'fl-reiniging':{page:0,x:290,y:668,w:180,h:40},
};

export function modelAsset(id){ return MODEL_ASSETS[id]||null; }
