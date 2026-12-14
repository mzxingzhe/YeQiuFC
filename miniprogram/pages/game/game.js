Page({
  data: {
    url: ''
  },

  onLoad(options) {
    const target = options && options.url ? decodeURIComponent(options.url) : '';
    if (!target) {
      wx.navigateBack();
      return;
    }
    this.setData({ url: target });
  }
});
