const path = require('path');

// Load env based on NETWORK env variable: "local" uses .env.local, default uses .env
const envFile = process.env.NETWORK === 'local' ? '.env.local' : '.env';
require('dotenv').config({ path: path.resolve(__dirname, '..', envFile) });

const { Connection, PublicKey } = require('@solana/web3.js');
const anchor = require('@coral-xyz/anchor');
const { Buffer } = require('buffer');

// Load IDL based on NETWORK
const idl = process.env.NETWORK === 'local'
  ? require('./idl/pinpet_local.json')
  : require('./idl/pinpet_main.json');

const PROGRAM_ID = new PublicKey(idl.address);

async function getCurveAccount(mint) {
  const mintPubkey = typeof mint === 'string' ? new PublicKey(mint) : mint;

  // Create connection
  const rpcUrl = process.env.SOLANA_RPC_URL;
  if (!rpcUrl) {
    throw new Error('SOLANA_RPC_URL not set in env');
  }
  const connection = new Connection(rpcUrl, 'confirmed');

  // Create Anchor provider (read-only, no wallet needed for fetching)
  const provider = new anchor.AnchorProvider(
    connection,
    // Dummy wallet for read-only operations
    {
      publicKey: PublicKey.default,
      signTransaction: async (tx) => tx,
      signAllTransactions: async (txs) => txs,
    },
    { commitment: 'confirmed' }
  );

  // Create program instance (Anchor 0.32: Program ID is read from idl.address)
  const program = new anchor.Program(idl, provider);

  // Calculate curve_account PDA address
  const [curveAccountPDA] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("borrowing_curve"),
      mintPubkey.toBuffer()
    ],
    PROGRAM_ID
  );

  // Fetch account data using Anchor
  let decodedData;
  try {
    decodedData = await program.account.borrowingBondingCurve.fetch(curveAccountPDA);
  } catch (fetchError) {
    // Fallback: manually decode
    const accountInfo = await connection.getAccountInfo(curveAccountPDA);
    if (!accountInfo) {
      throw new Error(`curve_account does not exist for mint: ${mint}`);
    }
    const accountsCoder = new anchor.BorshAccountsCoder(idl);
    try {
      decodedData = accountsCoder.decode('BorrowingBondingCurve', accountInfo.data);
    } catch (decodeError1) {
      try {
        decodedData = accountsCoder.decode('borrowingBondingCurve', accountInfo.data);
      } catch (decodeError2) {
        throw new Error(`Cannot decode account data: ${decodeError1.message}`);
      }
    }
  }

  // Calculate pool PDA addresses
  const [poolTokenAccountPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_token"), mintPubkey.toBuffer()],
    PROGRAM_ID
  );

  const [poolSolAccountPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_sol"), mintPubkey.toBuffer()],
    PROGRAM_ID
  );

  // Query balances concurrently
  const [
    poolTokenBalance,
    poolSolBalance
  ] = await Promise.all([
    connection.getTokenAccountBalance(poolTokenAccountPDA).catch(() => ({ value: { amount: '0' } })),
    connection.getBalance(poolSolAccountPDA)
  ]);

  // Convert data format
  return {
    lpTokenReserve: BigInt(decodedData.lpTokenReserve.toString()),
    lpSolReserve: BigInt(decodedData.lpSolReserve.toString()),
    price: BigInt(decodedData.price.toString()),
    borrowTokenReserve: BigInt(decodedData.borrowTokenReserve.toString()),
    borrowSolReserve: BigInt(decodedData.borrowSolReserve.toString()),

    swapFee: decodedData.swapFee,
    borrowFee: decodedData.borrowFee,
    feeDiscountFlag: decodedData.feeDiscountFlag,
    feeSplit: decodedData.feeSplit,
    borrowDuration: decodedData.borrowDuration,
    bump: decodedData.bump,

    baseFeeRecipient: decodedData.baseFeeRecipient.toString(),
    feeRecipient: decodedData.feeRecipient.toString(),
    mint: decodedData.mint.toString(),
    upOrderbook: decodedData.upOrderbook.toString(),
    downOrderbook: decodedData.downOrderbook.toString(),
    creator: decodedData.creator.toString(),

    initialVirtualSol: BigInt(decodedData.initialVirtualSol.toString()),
    initialVirtualToken: BigInt(decodedData.initialVirtualToken.toString()),
    poolType: decodedData.poolType,
    borrowPoolRatio: decodedData.borrowPoolRatio,

    poolTokenAccount: poolTokenAccountPDA.toString(),
    poolSolAccount: poolSolAccountPDA.toString(),
    poolTokenBalance: BigInt(poolTokenBalance.value.amount),
    poolSolBalance,

    _metadata: {
      accountAddress: curveAccountPDA.toString(),
      mintAddress: mintPubkey.toString()
    }
  };
}

function printCurveAccount(data) {
  console.log('\n=== Curve Account Info ===');
  console.log('Account Address:', data._metadata.accountAddress);
  console.log('Mint Address:', data._metadata.mintAddress);

  console.log('\n--- Core Reserve Data ---');
  console.log('LP Token Reserve:', data.lpTokenReserve.toString());
  console.log('LP SOL Reserve:', data.lpSolReserve.toString());
  console.log('Price:', data.price.toString());
  console.log('Borrow Token Reserve:', data.borrowTokenReserve.toString());
  console.log('Borrow SOL Reserve:', data.borrowSolReserve.toString());

  console.log('\n--- Fee Configuration ---');
  console.log('Swap Fee:', data.swapFee / 100, '%');
  console.log('Borrow Fee:', data.borrowFee / 100, '%');
  console.log('Fee Discount Flag:', data.feeDiscountFlag);
  console.log('Fee Split:', data.feeSplit);
  console.log('Borrow Duration:', data.borrowDuration, 'seconds');
  console.log('Bump:', data.bump);

  console.log('\n--- Pool Parameters ---');
  console.log('Initial Virtual SOL:', data.initialVirtualSol.toString(), `(${Number(data.initialVirtualSol) / 1e9} SOL)`);
  console.log('Initial Virtual Token:', data.initialVirtualToken.toString());
  console.log('Pool Type:', data.poolType === 0 ? '0 (Basic)' : '1 (Advanced)');
  console.log('Borrow Pool Ratio:', data.borrowPoolRatio, '%');

  console.log('\n--- Account Addresses ---');
  console.log('Creator:', data.creator);
  console.log('Base Fee Recipient:', data.baseFeeRecipient);
  console.log('Fee Recipient:', data.feeRecipient);
  console.log('Up Orderbook:', data.upOrderbook);
  console.log('Down Orderbook:', data.downOrderbook);
  console.log('Pool Token Account:', data.poolTokenAccount);
  console.log('Pool SOL Account:', data.poolSolAccount);

  console.log('\n--- Balance Info ---');
  console.log('Pool Token Balance:', data.poolTokenBalance.toString());
  console.log('Pool SOL Balance:', data.poolSolBalance / 1e9, 'SOL');
}

async function main() {
  const mint = process.env.MINT_ADDRESS;
  if (!mint) {
    console.error('Error: MINT_ADDRESS not set in env');
    process.exit(1);
  }

  const network = process.env.NETWORK === 'local' ? 'LOCAL' : 'MAIN';
  console.log(`Network: ${network}`);
  console.log(`RPC: ${process.env.SOLANA_RPC_URL}`);
  console.log(`Program ID: ${PROGRAM_ID.toString()}`);
  console.log(`Mint: ${mint}`);

  try {
    const data = await getCurveAccount(mint);
    printCurveAccount(data);
  } catch (error) {
    console.error('Failed to get curve account:', error.message);
    process.exit(1);
  }
}

main();
