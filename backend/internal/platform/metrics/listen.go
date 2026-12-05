package metrics

import (
	"log/slog"
	"net/http"
	"time"
)

// Listen serves /metrics on addr until Shutdown. The API does not use this;
// it mounts Handler on the public router. The worker has no Gin engine, so
// it listens here. A bind failure is logged and the process keeps running
// jobs — a scrape outage must not stop the outbox.
func Listen(addr string, log *slog.Logger) *http.Server {
	if addr == "" {
		addr = ":9092"
	}
	if log == nil {
		log = slog.Default()
	}
	mux := http.NewServeMux()
	mux.Handle("/metrics", Handler())
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
	srv := &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
	}
	go func() {
		log.Info("metrics listening", "addr", addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Error("metrics listen", "error", err, "addr", addr)
		}
	}()
	return srv
}
