// App.tsx
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getNetwork,
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";
import {
  Horizon,
  TransactionBuilder,
  BASE_FEE,
  Networks,
  Operation,
  Asset,
  Transaction,
  Account,
} from "@stellar/stellar-sdk";
import "./App.css";

type WalletState = {
  publicKey: string;
  network: string;
  provider: string;
};

type DetectionState = "checking" | "installed" | "missing";

const HORIZON_TESTNET_URL = "https://horizon-testnet.stellar.org";
const TESTNET_NAME = "TESTNET";

const horizonServer = new Horizon.Server(HORIZON_TESTNET_URL);

function shortenAddress(address: string): string {
  if (address.length <= 12) {
    return address;
  }

  return `${address.slice(0, 4)}...${address.slice(-4)}`;
}

function normalizeNetworkName(network: string): string {
  return network.toUpperCase() === TESTNET_NAME ? "Testnet" : network;
}

function getFriendlyWalletError(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = String((error as { message: unknown }).message).toLowerCase();

    if (
      message.includes("reject") ||
      message.includes("denied") ||
      message.includes("declined") ||
      message.includes("user")
    ) {
      return "Wallet connection was denied.";
    }

    if (
      message.includes("network") ||
      message.includes("failed to fetch") ||
      message.includes("timeout")
    ) {
      return "Network is unavailable. Please try again.";
    }
  }

  if (typeof error === "string") {
    const message = error.toLowerCase();

    if (
      message.includes("reject") ||
      message.includes("denied") ||
      message.includes("declined") ||
      message.includes("user")
    ) {
      return "Wallet connection was denied.";
    }

    if (
      message.includes("network") ||
      message.includes("failed to fetch") ||
      message.includes("timeout")
    ) {
      return "Network is unavailable. Please try again.";
    }
  }

  return "Unexpected wallet error. Please try again.";
}

function isHorizonNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "response" in error &&
    typeof (error as { response?: { status?: unknown } }).response?.status ===
      "number" &&
    (error as { response: { status: number } }).response.status === 404
  );
}

function getFriendlyBalanceError(error: unknown): string {
  if (isHorizonNotFoundError(error)) {
    return "Account not funded.";
  }

  if (typeof error === "object" && error !== null && "message" in error) {
    const message = String((error as { message: unknown }).message).toLowerCase();

    if (
      message.includes("network") ||
      message.includes("failed to fetch") ||
      message.includes("timeout")
    ) {
      return "Network is unavailable. Please try again.";
    }
  }

  return "Unable to fetch balance. Please try again.";
}

export default function App() {
  const [detectionState, setDetectionState] =
    useState<DetectionState>("checking");
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [appError, setAppError] = useState<string>("");
  const [balanceError, setBalanceError] = useState<string>("");
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isBalanceLoading, setIsBalanceLoading] = useState<boolean>(false);
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [destination, setDestination] = useState<string>("");
  const [sendAmount, setSendAmount] = useState<string>("");
  const [isSending, setIsSending] = useState<boolean>(false);
  const [txHash, setTxHash] = useState<string>("");
  const [txStatus, setTxStatus] = useState<"idle" | "success" | "failure">("idle");
  const copyTimerRef = useRef<number | null>(null);

  const shortAddress = useMemo(
    () => (wallet ? shortenAddress(wallet.publicKey) : ""),
    [wallet],
  );

  const resetCopyState = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    setIsCopied(false);
  }, []);

  const fetchBalance = useCallback(async (publicKey: string) => {
    setIsBalanceLoading(true);
    setBalanceError("");

    try {
      const account = await horizonServer.loadAccount(publicKey);
      const nativeBalance = account.balances.find(
        (accountBalance) => accountBalance.asset_type === "native",
      );

      if (!nativeBalance) {
        setBalance(null);
        setBalanceError("XLM balance unavailable.");
        return;
      }

      setBalance(`${nativeBalance.balance} XLM`);
    } catch (error: unknown) {
      setBalance(null);
      setBalanceError(getFriendlyBalanceError(error));
    } finally {
      setIsBalanceLoading(false);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    async function detectFreighter() {
      try {
        const connection = await isConnected();

        if (!isMounted) {
          return;
        }

        setDetectionState(connection.isConnected ? "installed" : "missing");

        if (connection.error) {
          setAppError("Freighter Wallet could not be reached.");
        }
      } catch {
        if (isMounted) {
          setDetectionState("missing");
          setAppError("Freighter Wallet not detected.");
        }
      }
    }

    void detectFreighter();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      resetCopyState();
    };
  }, [resetCopyState]);

  async function handleConnectWallet() {
    setIsConnecting(true);
    setAppError("");
    setBalanceError("");
    resetCopyState();

    try {
      const connection = await isConnected();

      if (!connection.isConnected) {
        setDetectionState("missing");
        setAppError("Freighter Wallet not detected.");
        return;
      }

      const access = await requestAccess();

      if (access.error || !access.address) {
        setAppError(getFriendlyWalletError(access.error));
        return;
      }

      const networkDetails = await getNetwork();

      if (networkDetails.error || !networkDetails.network) {
        setAppError("Unable to read the active wallet network.");
        return;
      }

      const connectedWallet: WalletState = {
        publicKey: access.address,
        network: networkDetails.network,
        provider: "Freighter",
      };

      setWallet(connectedWallet);

      if (networkDetails.network.toUpperCase() !== TESTNET_NAME) {
        setBalance(null);
        setBalanceError("Switch Freighter to Testnet to view this balance.");
        return;
      }

      await fetchBalance(access.address);
    } catch (error: unknown) {
      setAppError(getFriendlyWalletError(error));
    } finally {
      setIsConnecting(false);
    }
  }

  async function handleCopyAddress() {
    if (!wallet) {
      return;
    }

    try {
      await navigator.clipboard.writeText(wallet.publicKey);
      setIsCopied(true);

      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }

      copyTimerRef.current = window.setTimeout(() => {
        setIsCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      setAppError("Unable to copy address. Please copy it manually.");
    }
  }

  function handleDisconnect() {
    setWallet(null);
    setBalance(null);
    setAppError("");
    setBalanceError("");
    setIsConnecting(false);
    setIsBalanceLoading(false);
    resetCopyState();
  }

  function handleInstallFreighter() {
    window.location.href = "https://freighter.app/";
  }

  function handleRefreshBalance() {
    if (!wallet) {
      return;
    }

    if (wallet.network.toUpperCase() !== TESTNET_NAME) {
      setBalance(null);
      setBalanceError("Switch Freighter to Testnet to view this balance.");
      return;
    }

    void fetchBalance(wallet.publicKey);
  }

  async function handleSendXLM() {
    if (!wallet) {
      return;
    }

    if (wallet.network.toUpperCase() !== TESTNET_NAME) {
      setAppError("Switch Freighter to Testnet to send XLM.");
      return;
    }

    const trimmedDest = destination.trim();
    const trimmedAmount = sendAmount.trim();

    if (!trimmedDest) {
      setAppError("Please enter a destination address.");
      return;
    }

    const amountNum = parseFloat(trimmedAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      setAppError("Please enter a valid amount greater than 0.");
      return;
    }

    setIsSending(true);
    setTxStatus("idle");
    setTxHash("");
    setAppError("");

    try {
      const accountResponse = await horizonServer.loadAccount(wallet.publicKey);
      const sourceAccount = new Account(wallet.publicKey, accountResponse.sequence);

      const transaction = new TransactionBuilder(sourceAccount, {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(
          Operation.payment({
            destination: trimmedDest,
            asset: Asset.native(),
            amount: trimmedAmount,
          }),
        )
        .setTimeout(30)
        .build();

      const xdr = transaction.toXDR();
      const signed = await signTransaction(xdr, {
        networkPassphrase: Networks.TESTNET,
      });

      if (signed.error) {
        setAppError(getFriendlyWalletError(signed.error));
        setTxStatus("failure");
        return;
      }

      const signedTx = new Transaction(signed.signedTxXdr, Networks.TESTNET);
      const result = await horizonServer.submitTransaction(signedTx);

      setTxHash(result.hash);
      setTxStatus("success");
      setDestination("");
      setSendAmount("");
      await fetchBalance(wallet.publicKey);
    } catch (error: unknown) {
      setTxStatus("failure");
      if (
        typeof error === "object" &&
        error !== null &&
        "response" in error
      ) {
        const resp = (error as { response: { data?: { extras?: { result_codes?: Record<string, unknown> } } } }).response;
        const codes = resp?.data?.extras?.result_codes;
        if (codes) {
          setAppError(`Transaction failed: ${JSON.stringify(codes)}`);
        } else {
          setAppError("Transaction failed. The network rejected the request.");
        }
      } else {
        setAppError(getFriendlyWalletError(error));
      }
    } finally {
      setIsSending(false);
    }
  }

  return (
    <>
    <main className="app-shell">
      <section className="wallet-card" aria-live="polite">
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true">
            S
          </div>
          <div>
            <p className="eyebrow">Stellar Testnet</p>
            <h1>Freighter Wallet</h1>
          </div>
        </div>

        {detectionState === "checking" && (
          <div className="status-panel">
            <span className="spinner" aria-hidden="true" />
            <p>Checking Freighter Wallet...</p>
          </div>
        )}

        {detectionState === "missing" && (
          <div className="status-panel">
            <h2>Freighter Wallet not detected</h2>
            <p className="muted">
              Install Freighter to connect a Stellar Testnet wallet.
            </p>
            <button
              className="primary-button"
              type="button"
              onClick={handleInstallFreighter}
            >
              Install Freighter
            </button>
          </div>
        )}

        {detectionState === "installed" && !wallet && (
          <div className="connect-panel">
            <p className="muted">
              Connect your wallet to view your Testnet account and XLM balance.
            </p>
            <button
              className="primary-button"
              type="button"
              onClick={handleConnectWallet}
              disabled={isConnecting}
            >
              {isConnecting ? (
                <>
                  <span className="button-spinner" aria-hidden="true" />
                  Connecting
                </>
              ) : (
                "Connect Wallet"
              )}
            </button>
          </div>
        )}

        {wallet && (
          <div className="wallet-details">
            <div className="success-banner">Wallet Connected</div>

            <div className="address-box">
              <span className="label">Public Key</span>
              <strong>{shortAddress}</strong>
              <p>{wallet.publicKey}</p>
            </div>

            <div className="detail-grid">
              <div>
                <span className="label">Network</span>
                <strong>{normalizeNetworkName(wallet.network)}</strong>
              </div>
              <div>
                <span className="label">Provider</span>
                <strong>{wallet.provider}</strong>
              </div>
            </div>

            <div className="balance-card">
              <div>
                <span className="label">Current Balance</span>
                {isBalanceLoading ? (
                  <div className="loading-line">
                    <span className="spinner" aria-hidden="true" />
                    <strong>Loading balance</strong>
                  </div>
                ) : (
                  <strong>{balance ?? balanceError}</strong>
                )}
              </div>

              <button
                className="secondary-button"
                type="button"
                onClick={handleRefreshBalance}
                disabled={isBalanceLoading}
              >
                {isBalanceLoading ? "Refreshing" : "Refresh"}
              </button>
            </div>

            {wallet.network.toUpperCase() === TESTNET_NAME && (
              <div className="send-section">
                <span className="label">Send XLM</span>
                <div className="send-form">
                  <input
                    className="input-field"
                    type="text"
                    placeholder="Recipient address"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    disabled={isSending}
                  />
                  <div className="send-row">
                    <input
                      className="input-field amount-input"
                      type="number"
                      step="0.0000001"
                      min="0"
                      placeholder="Amount (XLM)"
                      value={sendAmount}
                      onChange={(e) => setSendAmount(e.target.value)}
                      disabled={isSending}
                    />
                    <button
                      className="primary-button send-button"
                      type="button"
                      onClick={handleSendXLM}
                      disabled={isSending || isConnecting}
                    >
                      {isSending ? (
                        <>
                          <span className="button-spinner" aria-hidden="true" />
                          Sending
                        </>
                      ) : (
                        "Send"
                      )}
                    </button>
                  </div>
                </div>
                {txStatus === "success" && (
                  <div className="tx-feedback tx-success">
                    <strong>Transaction successful</strong>
                    <span className="tx-hash">{txHash}</span>
                  </div>
                )}
                {txStatus === "failure" && (
                  <div className="tx-feedback tx-failure">
                    Transaction failed
                  </div>
                )}
              </div>
            )}

            <div className="action-row">
              <button
                className="secondary-button"
                type="button"
                onClick={handleCopyAddress}
              >
                {isCopied ? "Copied!" : "Copy Address"}
              </button>
              <button
                className="ghost-button"
                type="button"
                onClick={handleDisconnect}
              >
                Disconnect
              </button>
            </div>
          </div>
        )}

        {appError && <p className="error-message">{appError}</p>}
      </section>
    </main>

  </>
  );
}