#include "../src/source-recovery.hpp"
#include <QCoreApplication>
#include <QTextStream>
#include <stdexcept>

// Exercise native recovery policy without loading OBS or changing real sources.
int main(int argc,char **argv){
	QCoreApplication app(argc,argv);
	const auto check=[](bool value){if(!value)throw std::runtime_error("Source recovery assertion failed");};
	const QString token(64,'a'),badge="http://127.0.0.1:18772/overlay/"+token,clip="http://127.0.0.1:18772/clips/"+token;
	QJsonObject one{{"url",badge},{"ready",true},{"obsClients",1}},two{{"url",clip},{"ready",true},{"obsClients",0}};
	SourceRecovery recovery;QStringList refreshed;
	const auto refresh=[&](const QString &url){refreshed.append(url);return true;};
	recovery.update({one,two},100000,refresh);check(refreshed.isEmpty());
	recovery.update({one,two},119999,refresh);check(refreshed.isEmpty());
	recovery.update({one,two},120000,refresh);check(refreshed==QStringList{clip});
	one.insert("obsClients",0);recovery.update({one,two},125000,refresh);
	recovery.update({one,two},145000,refresh);check(refreshed==QStringList({clip,badge}));
	two.insert("obsClients",1);recovery.update({one,two},150000,refresh);
	two.insert("obsClients",0);recovery.update({one,two},155000,refresh);
	recovery.update({one,two},175000,refresh);check(refreshed.size()==2);
	recovery.update({one,two},180000,refresh);check(refreshed.last()==clip&&refreshed.size()==3);
	recovery.update({one,two},240000,refresh);recovery.update({one,two},300000,refresh);
	check(refreshed.count(clip)==3&&refreshed.count(badge)==3);
	recovery.update({one,two},360000,refresh);check(refreshed.size()==6);
	recovery.update({one,two},440000,refresh);check(refreshed.count(clip)==4);
	for(const auto &mode:QStringList{"playing","offline","error","wrong-url","inactive"}){
		SourceRecovery guard;int count=0;auto source=two;
		if(mode=="playing")source.insert("playing",true);
		if(mode=="offline")source.insert("ready",false);
		if(mode=="error")source.insert("error","Port occupied");
		if(mode=="wrong-url")source.insert("url","https://example.com");
		const auto attempt=[&](const QString &){if(mode=="inactive")return false;count++;return true;};
		guard.update({source},100000,attempt);guard.update({source},140000,attempt);check(count==0);
	}
	QTextStream(stdout)<<"Native recovery: independent badge/clip grace, retry limits, healthy/playing/offline/error/foreign/inactive safeguards passed.\n";
}
