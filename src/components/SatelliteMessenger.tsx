import React, { useState, useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { Send, Satellite, SignalHigh, SignalLow, SignalMedium, SignalZero, Settings, User, MapPin, Phone, ArrowLeft, Plus, MessageSquare } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type Message = {
  id: string;
  text: string;
  senderId: string;
  senderPhone: string;
  recipientPhone: string;
  timestamp: number;
  status: 'sending' | 'sent' | 'delivered';
};

type ConnectionState = 'disconnected' | 'searching' | 'connecting' | 'connected';

export default function SatelliteMessenger() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [signalStrength, setSignalStrength] = useState<number>(0);
  const [userId, setUserId] = useState<string>('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [isRegistered, setIsRegistered] = useState(false);
  
  // New state for contacts and routing
  const [activeContact, setActiveContact] = useState<string | null>(null);
  const [contacts, setContacts] = useState<string[]>([]);
  const [newContactPhone, setNewContactPhone] = useState('');
  const [isAddingContact, setIsAddingContact] = useState(false);
  
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Simulated Satellite Connection Sequence
  useEffect(() => {
    if (!isRegistered) return;

    let searchTimeout: NodeJS.Timeout;
    let connectTimeout: NodeJS.Timeout;

    const initiateConnection = () => {
      setConnectionState('searching');
      
      // Simulate searching for satellite
      searchTimeout = setTimeout(() => {
        setConnectionState('connecting');
        setSignalStrength(1);
        
        // Simulate establishing connection
        connectTimeout = setTimeout(() => {
          setConnectionState('connected');
          setSignalStrength(3);
          
          // Initialize actual socket connection
          const newSocket = io({
            path: '/socket.io',
          });
          
          setSocket(newSocket);
          
          newSocket.on('connect', () => {
            setUserId(newSocket.id || Math.random().toString(36).substring(7));
          });

          newSocket.on('chat message', (msg: Message) => {
            setMessages((prev) => {
              // Check if message already exists (e.g., we sent it)
              const exists = prev.find((m) => m.id === msg.id);
              if (exists) {
                return prev.map((m) => m.id === msg.id ? { ...m, status: 'delivered' } : m);
              }
              return [...prev, msg];
            });
            
            // Auto-add to contacts if we are the recipient or sender
            setContacts((prev) => {
              const newContacts = new Set(prev);
              if (msg.recipientPhone === phoneNumber && msg.senderPhone !== phoneNumber) {
                newContacts.add(msg.senderPhone);
              }
              if (msg.senderPhone === phoneNumber && msg.recipientPhone !== phoneNumber) {
                newContacts.add(msg.recipientPhone);
              }
              return Array.from(newContacts);
            });
          });

        }, 3000);
      }, 2000);
    };

    initiateConnection();

    // Randomly fluctuate signal strength when connected
    const signalInterval = setInterval(() => {
      if (connectionState === 'connected') {
        setSignalStrength((prev) => {
          const change = Math.random() > 0.5 ? 1 : -1;
          const newStrength = Math.max(1, Math.min(4, prev + change));
          return newStrength;
        });
      }
    }, 5000);

    return () => {
      clearTimeout(searchTimeout);
      clearTimeout(connectTimeout);
      clearInterval(signalInterval);
      if (socket) {
        socket.disconnect();
      }
    };
  }, [isRegistered]);

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || connectionState !== 'connected' || !socket || !activeContact) return;

    const newMessage: Message = {
      id: Math.random().toString(36).substring(2, 9),
      text: inputText,
      senderId: userId,
      senderPhone: phoneNumber,
      recipientPhone: activeContact,
      timestamp: Date.now(),
      status: 'sending',
    };

    // Optimistic update
    setMessages((prev) => [...prev, newMessage]);
    setInputText('');

    // Simulate satellite transmission delay
    setTimeout(() => {
      socket.emit('chat message', newMessage);
      setMessages((prev) => 
        prev.map((m) => m.id === newMessage.id ? { ...m, status: 'sent' } : m)
      );
    }, 800); // 800ms simulated latency
  };

  const formatTime = (timestamp: number) => {
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const renderSignalIcon = () => {
    if (connectionState === 'disconnected' || connectionState === 'searching') return <SignalZero className="w-5 h-5 text-red-500" />;
    if (signalStrength === 1) return <SignalLow className="w-5 h-5 text-orange-500" />;
    if (signalStrength === 2) return <SignalMedium className="w-5 h-5 text-yellow-500" />;
    return <SignalHigh className="w-5 h-5 text-emerald-500" />;
  };

  if (!isRegistered) {
    return (
      <div className="flex flex-col h-screen bg-zinc-950 text-zinc-100 font-sans items-center justify-center p-4">
        <div className="w-full max-w-sm bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl">
          <div className="flex justify-center mb-6">
            <div className="w-16 h-16 rounded-full bg-zinc-950 border border-zinc-800 flex items-center justify-center">
              <Satellite className="w-8 h-8 text-emerald-500" />
            </div>
          </div>
          <h1 className="text-2xl font-mono text-center mb-2">SatLink Terminal</h1>
          <p className="text-zinc-500 text-sm text-center mb-8">Register device to access the global satellite network.</p>
          <form onSubmit={(e) => { e.preventDefault(); if(phoneNumber.trim()) setIsRegistered(true); }} className="space-y-4">
            <div>
              <label className="block text-xs font-mono text-zinc-400 mb-1 uppercase">Phone Number</label>
              <div className="relative">
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-zinc-500" />
                <input
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+1 (555) 000-0000"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-xl py-3 pl-10 pr-4 text-zinc-100 focus:outline-none focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 transition-all"
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={!phoneNumber.trim()}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-50 disabled:hover:bg-emerald-600"
            >
              Initialize Connection
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Filter messages for active chat
  const activeMessages = messages.filter(
    (m) => 
      (m.senderPhone === phoneNumber && m.recipientPhone === activeContact) ||
      (m.senderPhone === activeContact && m.recipientPhone === phoneNumber)
  );

  return (
    <div className="flex flex-col h-screen bg-zinc-950 text-zinc-100 font-sans overflow-hidden">
      {/* Status Bar (Simulated) */}
      <div className="bg-zinc-900 border-b border-zinc-800 px-4 py-3 flex items-center justify-between shrink-0 z-10 shadow-md">
        <div className="flex items-center gap-3">
          {activeContact ? (
            <button 
              onClick={() => setActiveContact(null)}
              className="p-1 -ml-1 mr-1 rounded-full hover:bg-zinc-800 text-zinc-400"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : (
            <div className="relative">
              <Satellite className={cn(
                "w-6 h-6",
                connectionState === 'connected' ? "text-emerald-500" : "text-zinc-500",
                connectionState === 'searching' && "animate-pulse text-yellow-500"
              )} />
              {connectionState === 'connected' && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-zinc-900"></span>
              )}
            </div>
          )}
          <div className="flex flex-col">
            <span className="text-sm font-semibold tracking-wide uppercase text-zinc-200">
              {activeContact ? activeContact : 'SatLink Network'}
            </span>
            <span className="text-[10px] text-zinc-400 font-mono tracking-wider">
              {activeContact ? 'SECURE CHANNEL' : (
                <>
                  {connectionState === 'disconnected' && 'OFFLINE'}
                  {connectionState === 'searching' && 'ACQUIRING SATELLITE...'}
                  {connectionState === 'connecting' && 'HANDSHAKE IN PROGRESS...'}
                  {connectionState === 'connected' && 'SECURE CONNECTION'}
                </>
              )}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {renderSignalIcon()}
        </div>
      </div>

      {!activeContact ? (
        /* Contacts List View */
        <div className="flex-1 overflow-y-auto p-4 bg-zinc-950">
          {/* Connection Overlay */}
          {connectionState !== 'connected' && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-zinc-950/80 backdrop-blur-sm">
              <div className="w-24 h-24 mb-6 relative">
                <div className="absolute inset-0 border-4 border-zinc-800 rounded-full"></div>
                <div className="absolute inset-0 border-4 border-emerald-500 rounded-full border-t-transparent animate-spin"></div>
                <Satellite className="absolute inset-0 m-auto w-10 h-10 text-zinc-400 animate-pulse" />
              </div>
              <h2 className="text-xl font-mono text-zinc-200 mb-2">
                {connectionState === 'searching' ? 'SEARCHING SKY' : 'CONNECTING'}
              </h2>
              <p className="text-sm text-zinc-500 font-mono max-w-[250px] text-center">
                Ensure clear view of the sky. Point device towards the nearest satellite.
              </p>
            </div>
          )}

          <div className="flex justify-between items-center mb-6">
            <h2 className="text-lg font-mono text-zinc-300">Secure Contacts</h2>
            <button 
              onClick={() => setIsAddingContact(!isAddingContact)}
              className="w-8 h-8 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-emerald-500 hover:bg-zinc-800 transition-colors"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>

          {isAddingContact && (
            <form 
              onSubmit={(e) => {
                e.preventDefault();
                if (newContactPhone.trim()) {
                  setContacts(prev => Array.from(new Set([...prev, newContactPhone])));
                  setActiveContact(newContactPhone);
                  setNewContactPhone('');
                  setIsAddingContact(false);
                }
              }}
              className="mb-6 bg-zinc-900 border border-zinc-800 p-4 rounded-2xl"
            >
              <label className="block text-xs font-mono text-zinc-400 mb-2 uppercase">New Contact Phone</label>
              <div className="flex gap-2">
                <input
                  type="tel"
                  value={newContactPhone}
                  onChange={(e) => setNewContactPhone(e.target.value)}
                  placeholder="+1 (555) 000-0000"
                  className="flex-1 bg-zinc-950 border border-zinc-800 rounded-xl py-2 px-3 text-zinc-100 focus:outline-none focus:border-emerald-500/50 text-sm"
                  autoFocus
                />
                <button 
                  type="submit"
                  disabled={!newContactPhone.trim()}
                  className="bg-emerald-600 text-white px-4 rounded-xl text-sm font-semibold disabled:opacity-50"
                >
                  Chat
                </button>
              </div>
            </form>
          )}

          {contacts.length === 0 && !isAddingContact ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
              <MessageSquare className="w-12 h-12 mb-4 opacity-20" />
              <p className="font-mono text-sm">No active channels</p>
              <p className="text-xs mt-1 opacity-60">Add a contact to start messaging</p>
            </div>
          ) : (
            <div className="space-y-2">
              {contacts.map(contact => {
                const lastMsg = messages.filter(m => 
                  (m.senderPhone === phoneNumber && m.recipientPhone === contact) ||
                  (m.senderPhone === contact && m.recipientPhone === phoneNumber)
                ).pop();

                return (
                  <button
                    key={contact}
                    onClick={() => setActiveContact(contact)}
                    className="w-full flex items-center gap-4 p-4 bg-zinc-900 border border-zinc-800 rounded-2xl hover:border-zinc-700 transition-colors text-left"
                  >
                    <div className="w-12 h-12 rounded-full bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0">
                      <User className="w-5 h-5 text-zinc-500" />
                    </div>
                    <div className="flex-1 overflow-hidden">
                      <h3 className="font-mono text-zinc-200 truncate">{contact}</h3>
                      {lastMsg && (
                        <p className="text-sm text-zinc-500 truncate mt-0.5">
                          {lastMsg.senderPhone === phoneNumber ? 'You: ' : ''}{lastMsg.text}
                        </p>
                      )}
                    </div>
                    {lastMsg && (
                      <span className="text-[10px] font-mono text-zinc-600 shrink-0">
                        {formatTime(lastMsg.timestamp)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Active Chat View */
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-zinc-900 to-zinc-950">
            {/* Welcome Message */}
            {activeMessages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-zinc-500 space-y-4">
                <div className="w-16 h-16 rounded-full bg-zinc-900 flex items-center justify-center border border-zinc-800">
                  <MapPin className="w-8 h-8 text-emerald-500/50" />
                </div>
                <div className="text-center">
                  <p className="font-mono text-sm">Secure Channel Established</p>
                  <p className="text-xs mt-1 opacity-60">End-to-end encryption active with {activeContact}</p>
                </div>
              </div>
            )}

            {/* Messages */}
            {activeMessages.map((msg) => {
              const isMe = msg.senderId === userId;
              return (
                <div
                  key={msg.id}
                  className={cn(
                    "flex w-full",
                    isMe ? "justify-end" : "justify-start"
                  )}
                >
                  <div
                    className={cn(
                      "max-w-[80%] rounded-2xl px-4 py-2.5 shadow-sm relative group",
                      isMe
                        ? "bg-emerald-600 text-white rounded-br-sm"
                        : "bg-zinc-800 text-zinc-100 rounded-bl-sm border border-zinc-700/50"
                    )}
                  >
                    <p className="text-[15px] leading-relaxed break-words">{msg.text}</p>
                    <div
                      className={cn(
                        "flex items-center gap-1.5 mt-1",
                        isMe ? "justify-end text-emerald-200" : "justify-start text-zinc-500"
                      )}
                    >
                      <span className="text-[10px] font-mono">{formatTime(msg.timestamp)}</span>
                      {isMe && (
                        <span className="text-[10px] font-mono uppercase opacity-80">
                          {msg.status === 'sending' && 'Tx...'}
                          {msg.status === 'sent' && 'Sent'}
                          {msg.status === 'delivered' && 'Delivered'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {/* Input Area */}
          <div className="bg-zinc-900 border-t border-zinc-800 p-3 shrink-0 pb-[max(env(safe-area-inset-bottom),12px)]">
            <form
              onSubmit={handleSendMessage}
              className="flex items-end gap-2 max-w-3xl mx-auto"
            >
              <div className="flex-1 bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden focus-within:border-emerald-500/50 focus-within:ring-1 focus-within:ring-emerald-500/50 transition-all">
                <textarea
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage(e);
                    }
                  }}
                  placeholder={connectionState === 'connected' ? "Type a message..." : "Waiting for connection..."}
                  disabled={connectionState !== 'connected'}
                  className="w-full max-h-32 min-h-[44px] bg-transparent text-zinc-100 placeholder-zinc-600 px-4 py-3 resize-none focus:outline-none text-[15px]"
                  rows={1}
                />
              </div>
              <button
                type="submit"
                disabled={!inputText.trim() || connectionState !== 'connected'}
                className="w-[44px] h-[44px] shrink-0 rounded-full bg-emerald-600 flex items-center justify-center text-white disabled:opacity-50 disabled:bg-zinc-800 disabled:text-zinc-500 transition-colors hover:bg-emerald-500 active:scale-95"
              >
                <Send className="w-5 h-5 ml-0.5" />
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
