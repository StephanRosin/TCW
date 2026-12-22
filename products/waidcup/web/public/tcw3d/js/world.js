import * as THREE from 'three';
import { hillsideHeight } from './collision.js';
import { pbr } from './textures.js';

/** Create the scene with fog tuned to blend the forest into a hazy horizon. */
export function createScene() {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xbaccd4, 83, 325);
  return scene;
}

/** A light hazy horizon and deeper alpine blue overhead, aligned to the sun. */
export function createSky(scene) {
  const sun = new THREE.Vector3(-.66,.66,.43).normalize();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(600,48,32),new THREE.ShaderMaterial({
    side:THREE.BackSide, depthWrite:false,
    uniforms:{sun:{value:sun}},
    vertexShader:`
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
      }`,
    fragmentShader:`
      varying vec3 direction;
      uniform vec3 sun;
      float hash(vec2 p) {
        vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise(vec2 p) {
        vec2 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
                   mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
      }
      float clouds(vec2 p) {
        float amt=0.;
        float weight=.52;
        for(int i=0;i<5;i++){
          amt+=noise(p)*weight;
          p=mat2(1.73,1.08,-1.08,1.73)*p;
          weight*=.5;
        }
        return smoothstep(.49,.82,amt);
      }
      void main() {
        vec3 dir = normalize(direction);
        float h = max(0.,dir.y);
        float glow = max(0.,dot(dir,sun));
        vec3 sky = mix(vec3(.8,.9,.96),vec3(.045,.32,.68),smoothstep(0.,.84,pow(h,.57)));
        vec2 uv=dir.xz/(h+.06)*vec2(1.7,2.5);
        float coverage=clouds(uv)*smoothstep(.02,.24,h);
        sky=mix(sky,vec3(.89,.925,.94),coverage*.88);
        gl_FragColor = vec4(sky + vec3(1.,.94,.72) * (.27 * pow(glow,12.) + 1.5*pow(glow,650.)),1.);
        #include <colorspace_fragment>
      }`,
  }));
  sky.frustumCulled=false;
  sky.renderOrder=-1;
  scene.add(sky);
  return sun;
}

/** Sun (directional) + sky/hemisphere fill light, with shadows. */
export function createLights(scene, sunDir) {
  const hemi = new THREE.HemisphereLight(0xe1eeff, 0xe3c9aa, 1.92);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffefd9, 3.48);
  sun.position.copy(sunDir).multiplyScalar(160);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const s = 82;
  sun.shadow.camera.left = -s;
  sun.shadow.camera.right = s;
  sun.shadow.camera.top = s;
  sun.shadow.camera.bottom = -s;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 420;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  return sun;
}

/** Large grassy ground plane with a photoreal PBR grass texture. */
export function createGround(scene) {
  const size = 800;
  const mat = pbr({ dir: 'assets/textures/grass', color: 0xadd576, repeat: [size / 6, size / 6] });
  const terrain = new THREE.PlaneGeometry(size, size, size / 4, size / 4);
  terrain.rotateX(-Math.PI / 2);
  const vertices = terrain.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    vertices.setY(i, hillsideHeight(vertices.getX(i), vertices.getZ(i)));
  }
  terrain.computeVertexNormals();
  const ground = new THREE.Mesh(terrain, mat);
  ground.receiveShadow = true;
  scene.add(ground);
  return ground;
}
