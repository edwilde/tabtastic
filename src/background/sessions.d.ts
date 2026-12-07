declare namespace chrome.sessions {
  /** Store a value against a tab that lasts until the tab closes */
  function setTabValue(tabId: number, key: string, value: unknown): Promise<void>;
  /** Read a value stored against a tab */
  function getTabValue(tabId: number, key: string): Promise<unknown>;
  /** Remove a value stored against a tab */
  function removeTabValue(tabId: number, key: string): Promise<void>;
}
