const STORAGE_KEY = 'campus_football_webview_url';

Page({
  data: {
    gameUrl: ''
  },

  onLoad() {
    const app = getApp();
    const saved = wx.getStorageSync(STORAGE_KEY);
    this.setData({
      gameUrl: saved || app.globalData.defaultGameUrl
    });
  },

  onUrlInput(e) {
    this.setData({ gameUrl: (e.detail.value || '').trim() });
  },

  saveUrl() {
    const url = this.data.gameUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      wx.showToast({ title: '请填写完整的 https 地址', icon: 'none' });
      return;
    }
    wx.setStorageSync(STORAGE_KEY, url);
    wx.showToast({ title: '已保存', icon: 'success' });
  },

  resetUrl() {
    const app = getApp();
    wx.removeStorageSync(STORAGE_KEY);
    this.setData({ gameUrl: app.globalData.defaultGameUrl });
    wx.showToast({ title: '已恢复默认', icon: 'none' });
  },

  enterGame() {
    const url = this.data.gameUrl.trim();
    if (!/^https?:\/\//i.test(url) || url.includes('your-domain.example.com')) {
      wx.showModal({
        title: '请先配置游戏地址',
        content: '请先将 dist-pwa 部署为 HTTPS 页面，并在输入框中填入实际访问地址。',
        showCancel: false
      });
      return;
    }
    wx.setStorageSync(STORAGE_KEY, url);
    wx.navigateTo({
      url: `/pages/game/game?url=${encodeURIComponent(url)}`
    });
  }
});
