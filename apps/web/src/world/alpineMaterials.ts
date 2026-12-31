import { Mesh, MeshStandardMaterial, type Object3D } from "three";

// Keep the original snow maps. Blend a rotated second octave with the
// base grain so the same banks don't repeat each metre across the roofs.
export function frostFinish(material:MeshStandardMaterial) {
  material.normalScale.setScalar(.32);
  material.roughness=.82;
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace("#include <map_fragment>", /* glsl */ `
      #ifdef USE_MAP
        vec3 ridge = texture2D(map, vMapUv).rgb;
        vec2 across = mat2(.43,.9,-.9,.43)*vMapUv;
        vec3 drift = texture2D(map, across*.39).rgb;
        diffuseColor.rgb *= vec3(.66,.75,.83) + .135*ridge + .115*drift;
      #endif
    `);
  };
}

/** One-pass refraction of the same filtered HDR sky used for reflections.
 * This deliberately samples the environment, avoiding screen-space feedback
 * and a separate transmission render pass on mobile hardware. */
function crystalFinish(material:MeshStandardMaterial) {
  material.color.setHex(0x6db8d3);
  material.roughness=.21;
  material.metalness=.19;
  material.normalScale.setScalar(.35);
  material.flatShading=true;
  material.onBeforeCompile=shader=>{
    shader.vertexShader="varying vec3 vIce;\n"+shader.vertexShader.replace("#include <begin_vertex>","#include <begin_vertex>\nvIce = position;");
    shader.fragmentShader="varying vec3 vIce;\n"+shader.fragmentShader.replace("#include <opaque_fragment>", /* glsl */ `
      vec3 incoming = -normalize(vViewPosition);
      float fresnel = pow(1.0 - clamp(dot(-incoming, normal), 0.0, 1.0), 3.0);
      float facet = clamp(vIce.y*.16,0.0,1.0);
      #ifdef ENVMAP_TYPE_PMREM
        vec3 bend = refract(incoming, normal, .763);
        vec3 dir = transformDirectionByInverseViewMatrix(bend, viewMatrix);
        vec3 sky = textureLod(envMap, envMapRotation * dir, roughnessToMip(.24)).rgb;
        vec3 absorb = mix(vec3(.06,.29,.44),vec3(.45,.82,.91),facet);
        outgoingLight = mix(outgoingLight, sky*absorb, .31*(1.0-fresnel));
      #endif
      outgoingLight += (.16*facet + .27*fresnel)*vec3(.28,.72,.95);
      #include <opaque_fragment>
    `);
  };
}

/** Local material overrides belong to the displayed clone. Different
 * canvases and recovered WebGL contexts continue using the pristine cache. */
export function finishArchitecture(group:Object3D){
  const owned:MeshStandardMaterial[]=[];
  group.traverse(child=>{
    if(!(child instanceof Mesh) || !(child.material instanceof MeshStandardMaterial)) return;
    const original=child.material;
    const name=original.name;
    if(name!=="ArchIce" && name!=="ArchSnow" && name!=="ArchCliff" && !name.startsWith("Glow")) return;
    const material=original.clone();
    owned.push(material);
    child.material=material;
    if(name==="ArchIce") crystalFinish(material);
    else if(name==="ArchSnow") frostFinish(material);
    else if(name==="ArchCliff"){
      material.color.setHex(0x546d8e);
      material.flatShading=true;
      material.normalScale.setScalar(.47);
    } else {
      material.emissiveIntensity=.82;
      material.roughness=.31;
      material.flatShading=true;
    }
  });
  return ()=>owned.forEach(m=>m.dispose());
}
