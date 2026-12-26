// Bytes and SHA-256 for the immutable revisions in turbo-ai-model and lite-files.
// LFS objects use their published SHA-256. JSON and WASM are hashed after decoding.
export const modelPins = {
  lite: {
    'config.json': [861, '8eb740e8bbe4cff95ea7b4588d17a2432deb16e8075bc5828ff7ba9be94d982a'],
    'generation_config.json': [132, '87b916edaaab66b3899b9d0dd0752727dff6666686da0504d89ae0a6e055a013'],
    'tokenizer.json': [2104556, '9ca9acddb6525a194ec8ac7a87f24fbba7232a9a15ffa1af0c1224fcd888e47c'],
    'tokenizer_config.json': [3764, '4ec77d44f62efeb38d7e044a1db318f6a939438425312dfa333b8382dbad98df'],
    'onnx/model_quantized.onnx': [137147981, 'ecc1a19eece6494e2963cf74f78ace35916e8d0b803168ddd41db00979f18e39'],
  },
  q4f16_1: {
    'mlc-chat-config.json': [2041, '5439c03bdf4ee7cfe0f8a97a6588018b0144dc1280c71bbaea2853cdbab874b9'],
    'tokenizer.json': [7031645, 'c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539'],
    'tensor-cache.json': [102431, '23a54b5e9b271204561901b513c5b359498733429ee219ccc907eb1cd0790e3f'],
    'params_shard_0.bin': [68067328, '9f309954d310dc63adfaf3ef6aa987c681b8aa6d1b9686aa2525b454b0d058d5'],
    'params_shard_1.bin': [33234176, '6d174758dd299d9ef4222b1ad4283be832ebd43853951da25b50501ab1b75ba7'],
    'params_shard_2.bin': [33505280, '83e0b530bf5c44cbead1a6c220af81040a975f7c81fb708977a02e3ac8d7ffa7'],
    'params_shard_3.bin': [33053696, '5ff16197c197d8783d398d0c35fa9641e606e6e2dc1d53b9f26a0c9c17a97921'],
    'params_shard_4.bin': [33020928, 'a7a3d2b02aa9258154f250a714d1743672e423c5c7c8e5c5eefcb9bf337aa0fd'],
    'params_shard_5.bin': [29211648, '19dfd7a3064b84082915575c0e5a57fc1cd7108828e1ce9fbbbaf9db4b63b9af'],
    'params_shard_6.bin': [33297408, '192576d43956aa977ec60848b8a7fc8483b5fe38ca9669aa9a3ca2ba795a7a33'],
    'params_shard_7.bin': [14605824, '1ee25c2a41dad6833e000b7e3ec13a5a1761c32ffbed0ad8a98a6ad313338dc0'],
    'wasm': [5552384, 'a618074b30f7d022ab7886d0cf57be2aefdac342901d43bee4e19110e1b4b739'],
  },
  q4f32_1: {
    'mlc-chat-config.json': [2041, '6ac10b5805b22c82f1867d9be61530d03755e8741c2b7335f120ffa1c15ae8f1'],
    'tokenizer.json': [7031645, 'c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539'],
    'tensor-cache.json': [102431, 'bfb7adf1d3c1b8ea6606e6f126a126c575ce39381a4712ca65da992beb177e98'],
    'params_shard_0.bin': [68067328, 'cb329fab0c8928aa483b43cf425b8dc19c9b669418c102c0411f45fb0a515b55'],
    'params_shard_1.bin': [33234176, '08da1b93fd5d427aa7dafb5af8e2ffc68a630698186eb41abb1229f090fdd990'],
    'params_shard_2.bin': [33505280, '114106e371472c94f39c28834f95a44924eeac8202d9520bbb46d5f7457657c4'],
    'params_shard_3.bin': [33053696, '2de95c1472f18315d1bf1e26c34a79b2f3645141e221d9a7da825203ea6ee90e'],
    'params_shard_4.bin': [33020928, '8e6f54644b2cbbb9c041083c1e3a8a3475e3a5b37e5e361140e35cff5f50d9e6'],
    'params_shard_5.bin': [29211648, 'e78186d6ef6ddc381b5d1846ebb7c3ddc62bf5a1bc9544966fca084f5305f8a3'],
    'params_shard_6.bin': [33297408, '8d625775408fb8ffc99430e4293a7283cd372683965b982649c73daa856cb41d'],
    'params_shard_7.bin': [14605824, '5d333f26220b8c084c5019b0e25ff2bebf1cccbc7c1f1a59724f9ba6d4afb5a9'],
    'wasm': [5522575, '243ce2abda8d1758b19d44dada58240a4f5ddb075d74ab11a38d14d23bd0f753'],
  },
};
