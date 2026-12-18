// catalog.js — what "Set up Qwen" can download: fixed versions with their size
// and SHA-256, so a later change on a download page cannot break the setup or
// slip in another file.
//
// The two models come from the same maker with the same compression (AD-IQ4_XS).
// Uncensored is pinned to their release v1.8, the one this app was tuned with.
// The second file of both is the same one, so switching downloads only the first.

const HF = 'https://huggingface.co/AtomicChat';
const UNCENSORED = `${HF}/Qwen4-35B-A3B-Uncensored-GGUF/resolve/220263cd4e7087d6f95292b1facd6445b2326a07`;
const ORIGINAL = `${HF}/Qwen4-35B-A3B-GGUF/resolve/5f12303f04a298564d8dedf7c5061d608f7fe924`;
const LLAMA = 'https://github.com/ggml-org/llama.cpp/releases/download/b13043';

const SECOND = { size: 12800286912, sha256: 'e9fc67c0527a3c4f3e38f58da39378a276bd32f9b4583968964c75e45ac0b1f4' };

function shards(base, name, first) {
  const file = (n) => `${name}-0000${n}-of-00002.gguf`;
  return [
    { name: file(1), url: `${base}/${file(1)}`, ...first },
    { name: file(2), url: `${base}/${file(2)}`, ...SECOND },
  ];
}

export const MODELS = [
  {
    id: 'uncensored',
    title: 'Qwen4 Uncensored',
    about: 'The same model, changed so that it rarely refuses a request.',
    files: shards(UNCENSORED, 'Qwen4-35B-A3B-Uncensored-AD-IQ4_XS', { size: 22629933344, sha256: 'e7b03195f657e6e226fc2357efa631821794abc744bbbef049685f58c892cf47' }),
  },
  {
    id: 'original',
    title: 'Qwen4 Original',
    about: 'Qwen4 35B A3B as its makers released it, with their limits.',
    files: shards(ORIGINAL, 'Qwen4-35B-A3B-AD-IQ4_XS', { size: 21947277600, sha256: '45e84f670fd843fcd091f30129f7a9e4fc4286d3478bdc93a4ec87a1439ffec7' }),
  },
];

// Picture input: the same file works with both models.
export const VISION = {
  name: 'mmproj-Qwen4-35B-A3B-F16.gguf',
  url: `${ORIGINAL}/mmproj-Qwen4-35B-A3B-F16.gguf`,
  size: 899283104,
  sha256: '2cbab98319622627295d8bc182e79e504e5417c868633119fe1c0037561f1855',
};

const zip = (name, size, sha256) => ({ name, url: `${LLAMA}/${name}`, size, sha256 });

// llama.cpp b13043, the program that runs the model, for each kind of card.
export const RUNTIMES = {
  cuda13: {
    id: 'cuda13',
    title: 'NVIDIA',
    files: [
      zip('llama-b13043-bin-win-cuda-13.5-x64.zip', 235212254, '93391c3da27e339f6a882453da2c00a21aee18ab0e82e672c3af387afde6b242'),
      zip('cudart-llama-bin-win-cuda-13.5-x64.zip', 426314199, 'c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba'),
    ],
  },
  cuda12: {
    id: 'cuda12',
    title: 'NVIDIA, older driver',
    files: [
      zip('llama-b13043-bin-win-cuda-12.4-x64.zip', 376353870, 'a43b0335fbd77dcd1849db01d797c85069dd355114be7fc679371eab8f955cd3'),
      zip('cudart-llama-bin-win-cuda-12.4-x64.zip', 391443627, '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6'),
    ],
  },
  vulkan: {
    id: 'vulkan',
    title: 'AMD, Intel and others',
    files: [zip('llama-b13043-bin-win-vulkan-x64.zip', 38686035, 'd5a066fc096a97da4e26a37050bdcdaa18404f596dc59d147a771db0be13fc87')],
  },
};

export const totalSize = (files) => files.reduce((sum, f) => sum + f.size, 0);
