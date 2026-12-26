'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || !res.ok) throw new Error((res && res.error) || 'Error desconocido');
  return res.data;
}

const invoke = (channel) => (...args) => call(channel, ...args);

contextBridge.exposeInMainWorld('api', {
  // YouTube
  search: invoke('yt:search'),
  getVideo: invoke('yt:video'),
  getChannel: invoke('yt:channel'),
  getChannelByUrl: invoke('yt:channelByUrl'),
  getPlaylist: invoke('yt:playlist'),
  openUrl: invoke('yt:openUrl'),
  getVersions: invoke('yt:versions'),
  updateYtdlp: invoke('yt:update'),

  // Biblioteca local
  libraryGet: invoke('lib:get'),
  toggleSubscription: invoke('lib:toggleSub'),
  addPlaylist: invoke('lib:addPlaylist'),
  removePlaylist: invoke('lib:removePlaylist'),
  removeHistory: invoke('lib:removeHistory'),
  clearHistory: invoke('lib:clearHistory'),
  setSettings: invoke('lib:setSettings'),
  localPlaylist: invoke('lib:localPlaylist'),
  importTakeout: invoke('takeout:import'),

  // Reproductor
  playerPlay: invoke('player:play'),
  playerTogglePause: invoke('player:togglePause'),
  playerStop: invoke('player:stop'),
  playerSetVolume: invoke('player:setVolume'),
  playerSeek: invoke('player:seek'),
  playerAudioMenu: invoke('player:audioMenu'),
  playerSubtitleMenu: invoke('player:subtitleMenu'),
  playerSetAudioTrack: invoke('player:setAudioTrack'),
  playerSetSubtitleTrack: invoke('player:setSubtitleTrack'),
  playerState: invoke('player:state'),
  playerEmbedRect: invoke('player:embedRect'),
  playerSetFullscreen: invoke('player:setFullscreen'),
  playerQueueStep: invoke('player:queueStep'),
  playerQueueState: invoke('player:queueState'),
  controlsActivity: invoke('controls:activity'),
  debugState: invoke('debug:state'),
  debugSendKey: invoke('debug:sendKey'),
  debugMpvKey: invoke('debug:mpvKey'),
  debugFakeEnd: invoke('debug:fakeEnd'),
  onPlayerState: (cb) => {
    const listener = (_event, state) => cb(state);
    ipcRenderer.on('player:state', listener);
    return () => ipcRenderer.removeListener('player:state', listener);
  },
  onQueue: (cb) => {
    const listener = (_event, q) => cb(q);
    ipcRenderer.on('player:queue', listener);
    return () => ipcRenderer.removeListener('player:queue', listener);
  },
  onFullscreen: (cb) => {
    const listener = (_event, full) => cb(full);
    ipcRenderer.on('player:fullscreen', listener);
    return () => ipcRenderer.removeListener('player:fullscreen', listener);
  },

  // Cuenta de Google (inicio de sesión dentro de la app)
  googleStatus: invoke('google:status'),
  googleLogin: invoke('google:login'),
  googleSync: invoke('google:sync'),
  googleLogout: invoke('google:logout'),
  onGoogleProgress: (cb) => {
    const listener = (_event, text) => cb(text);
    ipcRenderer.on('google:progress', listener);
    return () => ipcRenderer.removeListener('google:progress', listener);
  },

  // Varios
  getAppInfo: invoke('app:info'),
  openExternal: invoke('app:openExternal'),
  openDataFolder: invoke('app:openDataFolder'),
});
