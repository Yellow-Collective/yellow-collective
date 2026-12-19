const { arrayify, concat, hexlify, hexZeroPad, splitSignature } = require("@ethersproject/bytes");
const { Logger } = require("@ethersproject/logger");
const { defineReadOnly } = require("@ethersproject/properties");
const { secp256k1 } = require("@noble/curves/secp256k1");

const logger = new Logger("signing-key/5.8.0");

function readKeyBytes(key, argument) {
  try {
    return arrayify(key);
  } catch {
    return logger.throwArgumentError("invalid key encoding", argument, "[REDACTED]");
  }
}

class SigningKey {
  constructor(privateKey) {
    const bytes = readKeyBytes(privateKey, "privateKey");
    if (bytes.length !== 32 || !secp256k1.utils.isValidPrivateKey(bytes)) {
      logger.throwArgumentError("invalid private key", "privateKey", "[REDACTED]");
    }

    defineReadOnly(this, "curve", "secp256k1");
    defineReadOnly(this, "privateKey", hexlify(bytes));
    defineReadOnly(this, "publicKey", hexlify(secp256k1.getPublicKey(bytes, false)));
    defineReadOnly(this, "compressedPublicKey", hexlify(secp256k1.getPublicKey(bytes, true)));
    defineReadOnly(this, "_isSigningKey", true);
  }

  _addPoint(other) {
    const current = secp256k1.ProjectivePoint.fromHex(arrayify(this.publicKey));
    const peer = secp256k1.ProjectivePoint.fromHex(arrayify(computePublicKey(other)));
    return hexlify(current.add(peer).toRawBytes(true));
  }

  signDigest(digest) {
    const bytes = arrayify(digest);
    if (bytes.length !== 32) logger.throwArgumentError("bad digest length", "digest", digest);
    const signature = secp256k1.sign(bytes, arrayify(this.privateKey), { lowS: true });
    return splitSignature({
      r: hexZeroPad("0x" + signature.r.toString(16), 32),
      s: hexZeroPad("0x" + signature.s.toString(16), 32),
      recoveryParam: signature.recovery,
    });
  }

  computeSharedSecret(otherKey) {
    const peer = arrayify(computePublicKey(otherKey));
    const sharedPoint = secp256k1.getSharedSecret(arrayify(this.privateKey), peer, false);
    return hexlify(sharedPoint.slice(1, 33));
  }

  static isSigningKey(value) {
    return Boolean(value && value._isSigningKey);
  }
}

function computePublicKey(key, compressed = false) {
  const bytes = readKeyBytes(key, "key");
  if (bytes.length === 32) {
    const signingKey = new SigningKey(bytes);
    return compressed ? signingKey.compressedPublicKey : signingKey.publicKey;
  }
  if (bytes.length !== 33 && bytes.length !== 65) {
    logger.throwArgumentError("invalid public or private key", "key", "[REDACTED]");
  }

  return hexlify(secp256k1.ProjectivePoint.fromHex(bytes).toRawBytes(compressed));
}

function recoverPublicKey(digest, signature) {
  const bytes = arrayify(digest);
  if (bytes.length !== 32) logger.throwArgumentError("bad digest length", "digest", digest);
  const { r, s, recoveryParam } = splitSignature(signature);
  const compact = secp256k1.Signature.fromCompact(concat([r, s]));
  return hexlify(compact.addRecoveryBit(recoveryParam).recoverPublicKey(bytes).toRawBytes(false));
}

module.exports = { SigningKey, computePublicKey, recoverPublicKey };
