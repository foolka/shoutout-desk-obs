#pragma once
#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QRegularExpression>
#include <functional>

// Each browser source owns its grace period and bounded retry history.
class SourceRecovery {
	struct State { qint64 missing=-1; QList<qint64> attempts; };
	QHash<QString,State> states;
public:
	void update(const QJsonArray &sources,qint64 now,const std::function<bool(const QString&)> &refresh) {
		static const QRegularExpression owned("^http://127\\.0\\.0\\.1:18772/(overlay|clips)/[a-f0-9]{64}$");
		for(const auto &value:sources){
			const auto source=value.toObject();const auto url=source.value("url").toString();
			if(!owned.match(url).hasMatch())continue;
			if(!states.contains(url)&&states.size()>=4)continue;
			auto &state=states[url];
			if(!source.value("ready").toBool()||!source.value("error").toString().isEmpty()||source.value("obsClients").toInt()>0){state.missing=-1;continue;}
			if(state.missing<0)state.missing=now;
			if(now-state.missing<20000||source.value("playing").toBool())continue;
			while(!state.attempts.isEmpty()&&now-state.attempts.first()>=300000)state.attempts.removeFirst();
			if(state.attempts.size()>=3||(!state.attempts.isEmpty()&&now-state.attempts.last()<60000))continue;
			if(refresh(url)){state.attempts.append(now);state.missing=now;}
		}
	}
};
