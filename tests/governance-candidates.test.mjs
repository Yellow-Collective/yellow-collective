import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  keccak256,
  stringToHex,
  zeroAddress,
  zeroHash,
} from "viem";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const extracted = { exports: {} };
const source = readFileSync(new URL("../utils/governance-candidates.ts", import.meta.url), "utf8");
const transpiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
});
vm.runInNewContext(transpiled.outputText, { require, exports: extracted.exports, module: extracted });

const {
  buildCandidateAttestation,
  buildCandidateCommentAttestation,
  buildSponsorshipAttestation,
  CANDIDATE_COMMENT_SCHEMA,
  CANDIDATE_SCHEMA,
  CANDIDATE_SPONSOR_SCHEMA,
  getCandidateId,
  hashCandidateProposal,
  isGovernorEoaSignature,
  isIndexedSponsorSignature,
  pickCandidateSponsors,
} = extracted.exports;

const token = "0x220e41499cf4d93a3629a5509410cbf9e6e0b109";
const proposer = "0x0000000000000000000000000000000000000001";
const recipient = "0x0000000000000000000000000000000000000011";
const salt = "0x" + "42".repeat(32);
const calls = {
  targets: [recipient],
  values: [7n],
  calldatas: ["0x12ab"],
  description: '{"title":"Fixture","description":"Review these transactions."}',
};
const signature = "0x" + "bc".repeat(65);

test("candidate IDs and EAS payloads match Builder's Base schema", () => {
  const expectedId = keccak256(encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "bytes32" }],
    [token, proposer, salt]
  ));
  const { candidateId, request } = buildCandidateAttestation({ token, proposer, salt, ...calls });
  assert.equal(candidateId, expectedId);
  assert.notEqual(getCandidateId(zeroAddress, proposer, salt), candidateId);
  assert.equal(request.schema, CANDIDATE_SCHEMA);
  assert.equal(request.data.recipient.toLowerCase(), token);
  assert.equal(request.data.revocable, true);
  assert.equal(request.data.refUID, zeroHash);
  assert.equal(request.data.value, 0n);
  assert.deepEqual(decodeAbiParameters(
    [
      { type: "bytes32" }, { type: "bytes32" }, { type: "address[]" },
      { type: "uint256[]" }, { type: "bytes[]" }, { type: "string" },
    ],
    request.data.data,
  ), [expectedId, salt, calls.targets, calls.values, calls.calldatas, calls.description]);
  assert.throws(
    () => buildCandidateAttestation({ token, proposer, salt, ...calls, calldatas: [] }),
    /Review the candidate/
  );
});

test("one proposal hash binds sponsor support to the creator, calls and exact description", () => {
  const hash = hashCandidateProposal(proposer, calls);
  const expected = keccak256(encodeAbiParameters(
    [
      { type: "address[]" }, { type: "uint256[]" }, { type: "bytes[]" },
      { type: "bytes32" }, { type: "address" },
    ],
    [calls.targets, calls.values, calls.calldatas, keccak256(stringToHex(calls.description)), proposer]
  ));
  assert.equal(hash, expected);
  assert.notEqual(hashCandidateProposal(proposer, { ...calls, description: calls.description + " " }), hash);
  assert.notEqual(hashCandidateProposal(proposer, { ...calls, values: [8n] }), hash);
  assert.notEqual(hashCandidateProposal(recipient, calls), hash);

  const candidateId = getCandidateId(token, proposer, salt);
  const request = buildSponsorshipAttestation(token, candidateId, hash, {
    signer: recipient, nonce: 2n, deadline: 999n, sig: signature,
  });
  assert.equal(request.schema, CANDIDATE_SPONSOR_SCHEMA);
  assert.deepEqual(decodeAbiParameters(
    [
      { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" },
      { type: "uint256" }, { type: "bytes" },
    ],
    request.data.data,
  ), [candidateId, hash, 2n, 999n, signature]);
  assert.equal(isIndexedSponsorSignature(signature), true);
  assert.equal(isIndexedSponsorSignature("0x1234"), false);
});

test("candidate signals use EAS sentiment values and permit standalone comments", () => {
  const candidateId = getCandidateId(token, proposer, salt);
  const parameters = [
    { type: "bytes32" }, { type: "uint8" }, { type: "string" }, { type: "bytes32" },
  ];
  for (const [signal, support] of [["FOR", 0], ["AGAINST", 1], ["ABSTAIN", 2], ["NONE", 3]]) {
    const request = buildCandidateCommentAttestation(token, candidateId, signal, " Comment ");
    assert.equal(request.schema, CANDIDATE_COMMENT_SCHEMA);
    assert.deepEqual(decodeAbiParameters(parameters, request.data.data), [candidateId, support, "Comment", zeroHash]);
  }
  assert.throws(() => buildCandidateCommentAttestation(token, candidateId, "NONE", " "), /Write a comment/);
});

test("promotion supplies up to 16 unique eligible sponsors ordered by address", () => {
  const sponsors = Array.from({ length: 19 }, (_, index) => ({
    signer: "0x" + (index + 1).toString(16).padStart(40, "0"),
    votes: BigInt(index),
    nonce: 2n,
    deadline: 999n,
    sig: signature,
  }));
  sponsors.push(sponsors[18]);
  const picked = Array.from(pickCandidateSponsors(sponsors));
  assert.equal(picked.length, 16);
  assert.equal(new Set(picked.map(({ signer }) => signer)).size, 16);
  assert.equal(picked[0].votes, 3n);
  assert.equal(picked.at(-1).votes, 18n);
  assert.deepEqual(picked.map(({ signer }) => signer), picked.map(({ signer }) => signer).sort());
});

test("EOA signature format matches Governor parity, length and low-s requirements", () => {
  const r = "01".repeat(32);
  const low = "02".repeat(32);
  const high = "ff".repeat(32);
  assert.equal(isGovernorEoaSignature(`0x${r}${low}1b`), true);
  assert.equal(isGovernorEoaSignature(`0x${r}${low}1c`), true);
  assert.equal(isGovernorEoaSignature(`0x${r}${low}00`), false);
  assert.equal(isGovernorEoaSignature(`0x${r}${low}`), false);
  assert.equal(isGovernorEoaSignature(`0x${r}${high}1b`), false);
});
