package com.strata.stratafield

import android.graphics.Color
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // The app is dark behind both bars, in light and dark colours, so their icons are always white.
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    // The page ends where the keyboard starts. Otherwise Android slides it up, under the clock.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { view, insets ->
      val keyboard = insets.getInsets(Type.ime()).bottom
      view.setPadding(0, 0, 0, keyboard)
      if (keyboard == 0) return@setOnApplyWindowInsetsListener insets
      val bars = insets.getInsets(Type.systemBars())
      WindowInsetsCompat.Builder(insets)
        .setInsets(Type.ime(), Insets.NONE)
        .setInsets(Type.systemBars(), Insets.of(bars.left, bars.top, bars.right, 0))
        .build()
    }
  }
}
