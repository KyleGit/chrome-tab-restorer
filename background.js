// Fire a notification when Chrome starts up
chrome.runtime.onStartup.addListener(() => {
  chrome.notifications.create('restore-prompt', {
    type: 'basic',
    iconUrl: 'icon.png',
    title: 'Restore Previous Session?',
    message: 'Click here to restore your recently closed tabs.',
    requireInteraction: true 
  });

  // 1. The 5-second self-destruct timer
  setTimeout(() => {
    chrome.notifications.clear('restore-prompt');
  }, 5000);
});

// Listen for clicks on the notification
chrome.notifications.onClicked.addListener((notificationId) => {
  if (notificationId === 'restore-prompt') {
    
    // 2. Grab the blank window Chrome just opened on startup
    chrome.windows.getLastFocused({}, (startupWindow) => {
      
      // Restore the previous session
      chrome.sessions.restore(null, (restoredSession) => {
        
        // Safety check: Only kill the startup window IF Chrome actually restored a whole new window
        if (restoredSession && restoredSession.window && startupWindow && startupWindow.id) {
          chrome.windows.remove(startupWindow.id);
        }
      });
    });
    
    // Clear the notification
    chrome.notifications.clear(notificationId);
  }
});