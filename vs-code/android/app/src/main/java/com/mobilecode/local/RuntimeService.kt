package com.mobilecode.local

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log

/**
 * Foreground service held while any local terminal or runtime task is running.
 * Without it Android freezes or kills a backgrounded app's processes, which would stop
 * e.g. `npm run dev` the moment the user switches to a browser to open localhost.
 * Stops itself when the last session ends. It does no work of its own.
 */
class RuntimeService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val n = synchronized(holders) { holders.size }
    if (n == 0) {
      stopSelf()
      return START_NOT_STICKY
    }
    val notification = notification(n)
    try {
      if (Build.VERSION.SDK_INT >= 34) startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      else startForeground(ID, notification)
    } catch (e: Exception) {
      // Not allowed right now (e.g. started from the background): sessions still run while the app is visible.
      Log.w(TAG, "foreground service not started: ${e.message}")
      stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun notification(n: Int): Notification {
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Local sessions", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Shown while terminals or dev servers run on this phone"
      })
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
    return b.setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
      .setContentTitle("MobileCode")
      .setContentText(if (n == 1) "1 local session running on this phone" else "$n local sessions running on this phone")
      .setContentIntent(open)
      .setOngoing(true)
      .build()
  }

  companion object {
    private const val TAG = "RuntimeService"
    private const val CHANNEL = "local-sessions"
    private const val ID = 4201
    private val holders = mutableSetOf<String>()

    /** Called while the app is in front (a session is being opened), when starting a service is allowed. */
    fun hold(context: Context, key: String) {
      val first = synchronized(holders) { holders.add(key) && holders.size == 1 }
      if (first) update(context)
    }

    /** Stops the service with the last session; never restarts it (that may be refused in the background). */
    fun release(context: Context, key: String) {
      val last = synchronized(holders) { holders.remove(key) && holders.isEmpty() }
      if (last) update(context)
    }

    private fun update(context: Context) {
      val app = context.applicationContext
      val empty = synchronized(holders) { holders.isEmpty() }
      try {
        if (empty) app.stopService(Intent(app, RuntimeService::class.java))
        else if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(Intent(app, RuntimeService::class.java))
        else app.startService(Intent(app, RuntimeService::class.java))
      } catch (e: Exception) {
        Log.w(TAG, "service update failed: ${e.message}")
      }
    }
  }
}
